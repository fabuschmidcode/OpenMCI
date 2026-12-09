// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Native ESP-IDF adapter: finds installations side by side, builds a project with the chosen
//! version and flashes the archived images with esptool.
//!

use crate::{describe, hidden_command, BuildResult, SerialPort};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct IdfInstall {
    pub path: PathBuf,
    pub version: semver::Version,
}

/// Reads MAJOR.MINOR.PATCH from `components/esp_common/include/esp_idf_version.h`.
pub(crate) fn read_version(idf: &Path) -> Option<semver::Version> {
    let header = fs::read_to_string(
        idf.join("components/esp_common/include/esp_idf_version.h"),
    )
    .ok()?;
    let part = |name: &str| -> Option<u64> {
        header.lines().find_map(|line| {
            let mut words = line.split_whitespace();
            (words.next() == Some("#define") && words.next() == Some(name))
                .then(|| words.next()?.parse().ok())
                .flatten()
        })
    };
    Some(semver::Version::new(
        part("ESP_IDF_VERSION_MAJOR")?,
        part("ESP_IDF_VERSION_MINOR")?,
        part("ESP_IDF_VERSION_PATCH")?,
    ))
}

fn install_at(path: &Path) -> Option<IdfInstall> {
    if !path.join("tools").join("idf.py").is_file() {
        return None;
    }
    Some(IdfInstall {
        path: path.to_path_buf(),
        version: read_version(path)?,
    })
}

/// Looks at each folder itself and at its `esp-idf*` subfolders. Newest version first.
pub(crate) fn find_installs(roots: &[PathBuf]) -> Vec<IdfInstall> {
    let mut found: Vec<IdfInstall> = Vec::new();
    for root in roots {
        let mut candidates = vec![root.clone()];
        if let Ok(entries) = fs::read_dir(root) {
            candidates.extend(
                entries
                    .filter_map(Result::ok)
                    .filter(|entry| entry.file_name().to_string_lossy().starts_with("esp-idf"))
                    .map(|entry| entry.path()),
            );
        }
        for install in candidates.iter().filter_map(|path| install_at(path)) {
            if !found.iter().any(|known| known.path == install.path) {
                found.push(install);
            }
        }
    }
    found.sort_by(|left, right| right.version.cmp(&left.version));
    found
}

/// `CORE_STUDIO_IDF_ROOT`, `IDF_PATH` and the default Espressif installer folder.
pub(crate) fn idf_installs() -> Vec<IdfInstall> {
    let mut roots: Vec<PathBuf> = ["CORE_STUDIO_IDF_ROOT", "IDF_PATH"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    roots.push(PathBuf::from(r"C:\Espressif\frameworks"));
    find_installs(&roots)
}

/// Empty `wanted` takes the newest version. "5.3" matches 5.3.x, "5.3.1" only that release.
pub(crate) fn select_install(wanted: &str, installs: &[IdfInstall]) -> Result<IdfInstall, String> {
    let wanted = wanted.trim();
    installs
        .iter()
        .find(|install| {
            let version = install.version.to_string();
            wanted.is_empty() || version == wanted || version.starts_with(&format!("{wanted}."))
        })
        .cloned()
        .ok_or_else(|| {
            let known: Vec<String> = installs.iter().map(|i| i.version.to_string()).collect();
            let wanted = if wanted.is_empty() { "irgendeine Version" } else { wanted };
            if known.is_empty() {
                format!("ESP-IDF ({wanted}) wurde nicht gefunden. Installiere ESP-IDF mit dem Espressif-Installer oder setze CORE_STUDIO_IDF_ROOT.")
            } else {
                format!("ESP-IDF {wanted} wurde nicht gefunden. Installiert: {}.", known.join(", "))
            }
        })
}

/// An IDF project is a folder with `CMakeLists.txt` and a `main` folder. A file inside the
/// project (e.g. `main/main.c`) leads to its root, up to three levels up.
pub(crate) fn project_root(path: &Path) -> Option<PathBuf> {
    let start = if path.is_dir() { path } else { path.parent()? };
    start
        .ancestors()
        .take(3)
        .find(|folder| folder.join("CMakeLists.txt").is_file() && folder.join("main").is_dir())
        .map(Path::to_path_buf)
}

pub(crate) const CHIPS: &[&str] = &["esp32", "esp32s2", "esp32s3", "esp32c2", "esp32c3", "esp32c5", "esp32c6", "esp32h2", "esp32p4"];

pub(crate) fn check_chip(chip: &str) -> Result<(), String> {
    if CHIPS.contains(&chip) {
        Ok(())
    } else {
        Err(format!("Unbekannter ESP-IDF-Chip «{chip}». Erlaubt: {}.", CHIPS.join(", ")))
    }
}

const MAIN_C: &str = r#"#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

void app_main(void)
{
    int count = 0;
    for (;;) {
        printf("Hallo von OpenMCI %d\n", count++);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
"#;

/// Writes the files of a minimal IDF project into an empty folder and returns `main/main.c`.
pub(crate) fn write_template(folder: &Path, name: &str) -> std::io::Result<PathBuf> {
    fs::write(
        folder.join("CMakeLists.txt"),
        format!("cmake_minimum_required(VERSION 3.16)\ninclude($ENV{{IDF_PATH}}/tools/cmake/project.cmake)\nproject({name})\n"),
    )?;
    let main = folder.join("main");
    fs::create_dir(&main)?;
    fs::write(main.join("CMakeLists.txt"), "idf_component_register(SRCS \"main.c\" INCLUDE_DIRS \".\")\n")?;
    fs::write(main.join("main.c"), MAIN_C)?;
    Ok(main.join("main.c"))
}

/// Command line for `cmd /D /S /C`: activate the IDF environment, then build.
pub(crate) fn build_line(install: &Path, project: &Path, chip: &str, output: &Path) -> String {
    format!(
        "\"\"{}\" >nul && idf.py -C \"{}\" -B \"{}\" -DIDF_TARGET={chip} build\"",
        install.join("export.bat").display(),
        project.display(),
        output.display()
    )
}

pub(crate) fn build(
    install: &IdfInstall,
    project: &Path,
    chip: &str,
    output: &Path,
) -> Result<BuildResult, String> {
    check_chip(chip)?;
    for path in [&install.path, project, output] {
        if path.to_string_lossy().contains(['"', '%']) {
            return Err(format!("Der Pfad «{}» enthält \" oder % und kann nicht an ESP-IDF übergeben werden.", path.display()));
        }
    }
    let mut command = hidden_command("cmd".into());
    // Started from Git Bash, export.bat would refuse to do anything.
    command.env_remove("MSYSTEM").arg("/D").arg("/S").arg("/C");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.raw_arg(build_line(&install.path, project, chip, output));
    }
    #[cfg(not(windows))]
    command.arg(build_line(&install.path, project, chip, output));
    run(&mut command, "ESP-IDF").map(|result| BuildResult { stdout: without_progress(&result.stdout), ..result })
}

/// Drops the progress lines of CMake (`-- …`) and Ninja (`[1/900] …`); a build writes about 1000 of them.
fn without_progress(output: &str) -> String {
    let number = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    let step = |line: &str| {
        let counter = line.strip_prefix('[').and_then(|rest| rest.split_once(']'));
        counter.and_then(|(counter, _)| counter.split_once('/')).is_some_and(|(at, of)| number(at) && number(of))
    };
    output.lines().filter(|line| !line.starts_with("-- ") && !step(line)).collect::<Vec<_>>().join("\n")
}

/// Files that `flash_args` in an IDF build folder lists, as relative paths.
pub(crate) fn flash_files(flash_args: &str) -> Vec<String> {
    flash_args
        .lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let (offset, file) = (words.next()?, words.next()?);
            (offset.starts_with("0x") && words.next().is_none()).then(|| file.replace('\\', "/"))
        })
        .collect()
}

fn esptool() -> Command {
    hidden_command(std::env::var_os("CORE_STUDIO_ESPTOOL").unwrap_or_else(|| "esptool".into()))
}

pub(crate) fn flash_command(chip: &str, port: &str, artifacts: &Path) -> Command {
    let mut command = esptool();
    command
        .current_dir(artifacts)
        .args(["--chip", chip, "-p", port, "-b", "460800"])
        .args(["--before", "default_reset", "--after", "hard_reset"])
        .args(["write_flash", "@flash_args"]);
    command
}

pub(crate) fn flash(chip: &str, port: &SerialPort, artifacts: &Path) -> Result<BuildResult, String> {
    check_chip(chip)?;
    if !crate::arduino::serial_ports()?.contains(port) {
        return Err("Der ausgewählte Port ist nicht mehr verfügbar. Suche die Ports erneut.".into());
    }
    run(&mut flash_command(chip, &port.address, artifacts), "esptool")
}

fn run(command: &mut Command, tool: &str) -> Result<BuildResult, String> {
    let output = command.output().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            format!("{tool} wurde nicht gefunden.")
        } else {
            describe(error)
        }
    })?;
    Ok(BuildResult {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into(),
        stderr: String::from_utf8_lossy(&output.stderr).into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_idf(folder: &Path, version: (u64, u64, u64)) {
        fs::create_dir_all(folder.join("tools")).unwrap();
        fs::write(folder.join("tools/idf.py"), b"").unwrap();
        let include = folder.join("components/esp_common/include");
        fs::create_dir_all(&include).unwrap();
        fs::write(
            include.join("esp_idf_version.h"),
            format!(
                "#pragma once\n#define ESP_IDF_VERSION_MAJOR   {}\n#define ESP_IDF_VERSION_MINOR   {}\n#define ESP_IDF_VERSION_PATCH   {}\n#define ESP_IDF_VERSION_VAL(major, minor, patch) 1\n",
                version.0, version.1, version.2
            ),
        )
        .unwrap();
    }

    #[test]
    fn finds_two_versions_side_by_side_and_selects_by_binding() {
        let root = tempfile::tempdir().unwrap();
        fake_idf(&root.path().join("esp-idf-v5.1.4"), (5, 1, 4));
        fake_idf(&root.path().join("esp-idf-v5.3.1"), (5, 3, 1));
        fs::create_dir_all(root.path().join("esp-idf-broken")).unwrap();

        let installs = find_installs(&[root.path().into(), root.path().join("esp-idf-v5.1.4")]);
        assert_eq!(installs.len(), 2);
        assert_eq!(installs[0].version.to_string(), "5.3.1");
        assert_eq!(select_install("", &installs).unwrap().version.to_string(), "5.3.1");
        assert_eq!(select_install("5.1", &installs).unwrap().version.to_string(), "5.1.4");
        assert_eq!(select_install("5.1.4", &installs).unwrap().version.to_string(), "5.1.4");
        assert!(select_install("5.1.40", &installs).is_err());
        let missing = select_install("4.4", &installs).unwrap_err();
        assert!(missing.contains("5.3.1, 5.1.4"), "{missing}");
        assert!(select_install("", &[]).unwrap_err().contains("CORE_STUDIO_IDF_ROOT"));
    }

    #[test]
    fn recognises_the_project_root_from_a_source_file() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("blink");
        fs::create_dir_all(project.join("main")).unwrap();
        fs::write(project.join("CMakeLists.txt"), b"").unwrap();
        fs::write(project.join("main/main.c"), b"").unwrap();
        assert_eq!(project_root(&project.join("main/main.c")).unwrap(), project);
        assert_eq!(project_root(&project).unwrap(), project);
        assert!(project_root(root.path()).is_none());
    }

    #[test]
    fn composes_build_and_flash_commands() {
        let line = build_line(
            Path::new(r"C:\Espressif\frameworks\esp-idf-v5.3.1"),
            Path::new(r"S:\05 Projekte\blink"),
            "esp32s3",
            Path::new(r"C:\Temp\b 1"),
        );
        assert_eq!(
            line,
            r#"""C:\Espressif\frameworks\esp-idf-v5.3.1\export.bat" >nul && idf.py -C "S:\05 Projekte\blink" -B "C:\Temp\b 1" -DIDF_TARGET=esp32s3 build""#
        );
        assert!(check_chip("esp32s3").is_ok());
        assert!(check_chip("esp32s3 & del").is_err());

        let command = flash_command("esp32c3", "COM7", Path::new("C:/a"));
        let args: Vec<_> = command.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
        assert_eq!(args.last().unwrap(), "@flash_args");
        assert!(args.windows(2).any(|pair| pair == ["-p", "COM7"]));
        assert_eq!(command.get_current_dir(), Some(Path::new("C:/a")));
    }

    #[test]
    fn progress_lines_do_not_hide_the_errors() {
        let log = "-- Found Git\r\n[1/900] Building C object a.c.obj\r\nFAILED: main.c.obj\r\nC:/x/main.c:1:23: error: weg\r\n[ 12] bleibt\r\n[a/b] bleibt\r\n";
        assert_eq!(without_progress(log), "FAILED: main.c.obj\nC:/x/main.c:1:23: error: weg\n[ 12] bleibt\n[a/b] bleibt");
    }

    #[test]
    fn reads_flash_files_from_flash_args() {
        let files = flash_files(
            "--flash_mode dio --flash_freq 80m --flash_size 2MB\n0x0 bootloader/bootloader.bin\n0x8000 partition_table/partition-table.bin\n0x10000 blink.bin\n",
        );
        assert_eq!(
            files,
            ["bootloader/bootloader.bin", "partition_table/partition-table.bin", "blink.bin"]
        );
    }
}
