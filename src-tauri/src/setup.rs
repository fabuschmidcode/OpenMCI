// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! First start: shows which tools are missing and installs them when the user asks for it.
//! Every network access here starts from a click in «Werkzeuge einrichten».

use crate::{
    arduino::{self, arduino_cli},
    describe, toolchain, BuildResult,
};
use serde::Serialize;
use std::{
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, TryLockError},
};
use tauri::Emitter;

const ESP32_CORE: &str = "esp32:esp32";
/// The Arduino-ESP32 version OpenMCI was tested with.
const ESP32_VERSION: &str = "4.0.0";
const AVR_CORE: &str = "arduino:avr";

/// Arduino-ESP32 4.x calls its prelink script without quotes, which breaks the link step on
/// Windows when a path contains spaces. `platform.local.txt` overrides the hook.
const LINK_FIX_KEY: &str = "recipe.hooks.linking.prelink.1.pattern.windows=";
const LINK_FIX: &str = r#"recipe.hooks.linking.prelink.1.pattern.windows=cmd /d /c call "{runtime.platform.path}\tools\configure_link_libs.cmd" "{build.path}" "{compiler.sdk.path}""#;

static SETUP: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    source: toolchain::ToolSource,
    cli: Option<String>,
    cli_error: Option<String>,
    esp32: Option<String>,
    avr: Option<String>,
    esptool: bool,
    /// ESP32 package versions that still need the link fix.
    link_fix_missing: Vec<String>,
    recommended_esp32: &'static str,
}

/// Folders of the installed ESP32 package versions, with their version names.
fn esp32_platforms(data: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir(data.join("packages/esp32/hardware/esp32")) else {
        return Vec::new();
    };
    let mut platforms: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| Some((entry.file_name().to_str()?.to_owned(), entry.path())))
        .collect();
    platforms.sort();
    platforms
}

fn needs_link_fix(platform: &Path) -> bool {
    platform.join("tools/configure_link_libs.cmd").is_file()
        && !fs::read_to_string(platform.join("platform.local.txt"))
            .unwrap_or_default()
            .lines()
            .any(|line| line.trim() == LINK_FIX)
}

/// Writes the link fix into `platform.local.txt`. Other lines stay; an older value of the same
/// hook is replaced. Does nothing for packages without the prelink script.
pub(crate) fn ensure_link_fix(platform: &Path) -> Result<bool, String> {
    if !needs_link_fix(platform) {
        return Ok(false);
    }
    let file = platform.join("platform.local.txt");
    let current = match fs::read_to_string(&file) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(describe(error)),
    };
    let mut lines: Vec<&str> = current
        .lines()
        .filter(|line| !line.trim_start().starts_with(LINK_FIX_KEY))
        .collect();
    lines.push(LINK_FIX);
    fs::write(&file, lines.join("\n") + "\n").map_err(describe)?;
    Ok(true)
}

fn cli_version_string() -> Result<String, String> {
    #[derive(serde::Deserialize)]
    struct CliVersion {
        #[serde(rename = "VersionString")]
        version: String,
    }
    let json = arduino::cli_version()?;
    serde_json::from_str::<CliVersion>(&json)
        .map(|parsed| parsed.version)
        .map_err(|error| error.to_string())
}

fn esptool_ready(data: Option<&Path>) -> bool {
    std::env::var_os("CORE_STUDIO_ESPTOOL").is_some_and(|tool| Path::new(&tool).is_file())
        || data.and_then(toolchain::find_esptool).is_some()
}

fn status() -> ToolStatus {
    let mut status = ToolStatus {
        source: toolchain::source(),
        cli: None,
        cli_error: None,
        esp32: None,
        avr: None,
        esptool: esptool_ready(None),
        link_fix_missing: Vec::new(),
        recommended_esp32: ESP32_VERSION,
    };
    match cli_version_string() {
        Ok(version) => status.cli = Some(version),
        Err(error) => {
            status.cli_error = Some(error);
            return status;
        }
    }
    if toolchain::needs_setup() {
        return status;
    }
    match arduino::installed_cores_in(&toolchain::standard()) {
        Ok(cores) => {
            let version = |id: &str| cores.iter().find(|(core, _)| core == id).map(|(_, v)| v.clone());
            status.esp32 = version(ESP32_CORE);
            status.avr = version(AVR_CORE);
        }
        Err(error) => status.cli_error = Some(error),
    }
    if let Ok(data) = arduino::data_dir() {
        status.esptool = esptool_ready(Some(&data));
        if cfg!(windows) {
            status.link_fix_missing = esp32_platforms(&data)
                .into_iter()
                .filter(|(_, folder)| needs_link_fix(folder))
                .map(|(version, _)| version)
                .collect();
        }
    }
    status
}

#[tauri::command]
pub async fn tool_status() -> Result<ToolStatus, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(status()))
        .await
        .map_err(|error| error.to_string())?
}

/// The `core install` argument for a package choice from the setup page.
fn core_argument(package: &str) -> Result<String, String> {
    match package {
        "esp32" => Ok(format!("{ESP32_CORE}@{ESP32_VERSION}")),
        "avr" => Ok(AVR_CORE.into()),
        other => Err(format!("Unbekanntes Boardpaket «{other}».")),
    }
}

/// Version of the package a `core install` argument such as `esp32:esp32@4.0.0` refers to.
fn already_installed<'a>(installed: &'a [(String, String)], core: &str) -> Option<&'a str> {
    let id = core.split('@').next().unwrap_or(core);
    installed
        .iter()
        .find(|(name, _)| name == id)
        .map(|(_, version)| version.as_str())
}

/// What a terminal would show at the end of a line: the CLI rewrites its progress with `\r`.
fn final_text(line: &str) -> &str {
    line.trim_end().rsplit('\r').next().unwrap_or_default()
}

/// Runs one CLI step, sends every output line to the page and keeps the full log.
fn run_step(app: &tauri::AppHandle, log: &mut String, title: &str, command: &mut Command) -> Result<bool, String> {
    let mut emit = |line: &str| {
        log.push_str(line);
        log.push('\n');
        let _ = app.emit("tool-setup", line);
    };
    emit(&format!("▶ {title}"));
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                arduino::CLI_MISSING.to_string()
            } else {
                describe(error)
            }
        })?;
    let mut stderr = child.stderr.take();
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(stream) = stderr.as_mut() {
            let _ = stream.read_to_string(&mut text);
        }
        text
    });
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let line = final_text(&line);
            if !line.is_empty() {
                emit(line);
            }
        }
    }
    let success = child.wait().map_err(describe)?.success();
    for line in errors.join().unwrap_or_default().lines().filter(|line| !line.trim().is_empty()) {
        emit(line.trim_end());
    }
    Ok(success)
}

fn install(app: &tauri::AppHandle, packages: &[String]) -> Result<BuildResult, String> {
    if packages.is_empty() {
        return Err("Wähle mindestens ein Boardpaket.".into());
    }
    let cores = packages.iter().map(|package| core_argument(package)).collect::<Result<Vec<_>, _>>()?;
    let _guard = match SETUP.try_lock() {
        Ok(guard) => guard,
        Err(TryLockError::WouldBlock) => return Err("Die Einrichtung läuft bereits.".into()),
        Err(TryLockError::Poisoned(error)) => error.into_inner(),
    };
    let mut log = String::new();
    let index = ["--additional-urls", toolchain::ESP32_INDEX];
    let fail = |log: String, step: &str| BuildResult {
        success: false,
        stdout: log,
        stderr: format!("{step} ist fehlgeschlagen. Prüfe die Internetverbindung und versuche es erneut."),
    };
    if !run_step(app, &mut log, "Paketlisten laden", arduino_cli().args(["core", "update-index"]).args(index))? {
        return Ok(fail(log, "Das Laden der Paketlisten"));
    }
    if !run_step(app, &mut log, "Bibliothekskatalog laden", arduino_cli().args(["lib", "update-index"]))? {
        return Ok(fail(log, "Das Laden des Bibliothekskatalogs"));
    }
    // `core install` would replace another version, which can break a project bound to it.
    let installed = arduino::installed_cores_in(&toolchain::standard())?;
    for core in &cores {
        if let Some(version) = already_installed(&installed, core) {
            let note = format!("Boardpaket {core}: Version {version} ist schon installiert und bleibt unverändert.");
            let _ = app.emit("tool-setup", &note);
            log.push_str(&note);
            log.push('\n');
            continue;
        }
        let title = format!("Boardpaket {core} installieren (das dauert einige Minuten)");
        if !run_step(app, &mut log, &title, arduino_cli().args(["core", "install", core]).args(index))? {
            return Ok(fail(log, &format!("Die Installation von {core}")));
        }
    }
    let data = arduino::data_dir()?;
    if cfg!(windows) {
        for (version, folder) in esp32_platforms(&data) {
            if ensure_link_fix(&folder)? {
                log.push_str(&format!("Leerzeichen-Korrektur für ESP32 {version} gesetzt.\n"));
                let _ = app.emit("tool-setup", format!("Leerzeichen-Korrektur für ESP32 {version} gesetzt."));
            }
        }
    }
    if !esptool_ready(None) {
        if let Some(tool) = toolchain::find_esptool(&data) {
            // Only this setup thread changes the variable; readers go through std's env lock.
            std::env::set_var("CORE_STUDIO_ESPTOOL", tool);
        }
    }
    let _ = app.emit("tool-setup", "✔ Fertig");
    log.push_str("✔ Fertig\n");
    Ok(BuildResult { success: true, stdout: log, stderr: String::new() })
}

#[tauri::command]
pub async fn install_tools(app: tauri::AppHandle, packages: Vec<String>) -> Result<BuildResult, String> {
    tauri::async_runtime::spawn_blocking(move || install(&app, &packages))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn platform_with_script() -> tempfile::TempDir {
        let platform = tempfile::tempdir().unwrap();
        fs::create_dir_all(platform.path().join("tools")).unwrap();
        fs::write(platform.path().join("tools/configure_link_libs.cmd"), b"@echo off").unwrap();
        platform
    }

    #[test]
    fn writes_the_link_fix_once_and_keeps_other_lines() {
        let platform = platform_with_script();
        let local = platform.path().join("platform.local.txt");
        fs::write(&local, "compiler.cpp.extra_flags=-DTEST\nrecipe.hooks.linking.prelink.1.pattern.windows=alt\n").unwrap();

        assert!(needs_link_fix(platform.path()));
        assert!(ensure_link_fix(platform.path()).unwrap());
        let text = fs::read_to_string(&local).unwrap();
        assert!(text.contains("compiler.cpp.extra_flags=-DTEST"));
        assert!(text.contains(LINK_FIX));
        assert!(!text.contains("pattern.windows=alt"));
        assert_eq!(text.matches(LINK_FIX_KEY).count(), 1);

        assert!(!ensure_link_fix(platform.path()).unwrap(), "zweiter Lauf ändert nichts");
        assert_eq!(fs::read_to_string(&local).unwrap(), text);
    }

    #[test]
    fn creates_the_local_file_and_skips_packages_without_the_script() {
        let platform = platform_with_script();
        assert!(ensure_link_fix(platform.path()).unwrap());
        assert_eq!(fs::read_to_string(platform.path().join("platform.local.txt")).unwrap(), format!("{LINK_FIX}\n"));

        let other = tempfile::tempdir().unwrap();
        assert!(!needs_link_fix(other.path()));
        assert!(!ensure_link_fix(other.path()).unwrap());
        assert!(!other.path().join("platform.local.txt").exists());
    }

    #[test]
    fn lists_installed_esp32_versions() {
        let data = tempfile::tempdir().unwrap();
        let root = data.path().join("packages/esp32/hardware/esp32");
        fs::create_dir_all(root.join("4.0.0")).unwrap();
        fs::create_dir_all(root.join("3.3.0")).unwrap();
        let versions: Vec<_> = esp32_platforms(data.path()).into_iter().map(|(version, _)| version).collect();
        assert_eq!(versions, ["3.3.0", "4.0.0"]);
        assert!(esp32_platforms(&data.path().join("leer")).is_empty());
    }

    #[test]
    fn keeps_only_the_last_progress_text_of_a_line() {
        assert_eq!(final_text("\rindex 0 B / 4 MiB 0.00%\rindex heruntergeladen\r"), "index heruntergeladen");
        assert_eq!(final_text("fertig  "), "fertig");
        assert_eq!(final_text(""), "");
    }

    #[test]
    fn leaves_installed_packages_alone_whatever_their_version() {
        let installed = [("esp32:esp32".to_string(), "4.1.0".to_string())];
        assert_eq!(already_installed(&installed, "esp32:esp32@4.0.0"), Some("4.1.0"));
        assert_eq!(already_installed(&installed, "arduino:avr"), None);
        assert_eq!(already_installed(&[], "esp32:esp32@4.0.0"), None);
    }

    #[test]
    fn maps_package_choices_to_pinned_cores() {
        assert_eq!(core_argument("esp32").unwrap(), "esp32:esp32@4.0.0");
        assert_eq!(core_argument("avr").unwrap(), "arduino:avr");
        assert!(core_argument("esp8266").is_err());
    }

    /// Installs the small AVR package into a fresh folder and builds Blink for the Uno.
    /// Needs internet and an Arduino CLI in `CORE_STUDIO_ARDUINO_CLI`.
    #[test]
    #[ignore = "Benötigt Internet und Arduino CLI"]
    fn installs_avr_into_an_empty_folder_and_compiles_blink() {
        let home = tempfile::Builder::new().prefix("OpenMCI Test ").tempdir().unwrap();
        let cli = std::env::var_os("CORE_STUDIO_ARDUINO_CLI").expect("CORE_STUDIO_ARDUINO_CLI fehlt");
        let run = |args: &[&str]| {
            let output = Command::new(&cli)
                .args(args)
                .env("ARDUINO_DIRECTORIES_DATA", home.path().join("data"))
                .env("ARDUINO_DIRECTORIES_DOWNLOADS", home.path().join("downloads"))
                .env("ARDUINO_DIRECTORIES_USER", home.path().join("user"))
                .output()
                .unwrap();
            assert!(output.status.success(), "{args:?}: {}", String::from_utf8_lossy(&output.stderr));
        };
        run(&["core", "update-index"]);
        run(&["core", "install", AVR_CORE]);
        let sketch = home.path().join("Blink Test");
        fs::create_dir_all(&sketch).unwrap();
        fs::write(sketch.join("Blink Test.ino"), include_str!("../../examples/Blink/Blink.ino")).unwrap();
        run(&["compile", "--fqbn", "arduino:avr:uno", sketch.to_str().unwrap()]);
    }
}
