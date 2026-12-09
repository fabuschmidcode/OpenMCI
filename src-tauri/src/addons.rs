// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Optional helper programs: Espressif's simulator and clangd for the code editor.
//! They are downloaded only after a click, checked against a fixed SHA-256 sum and unpacked
//! below the tools folder. An ESP-IDF installation that already has them is used as well.

use crate::{describe, hidden_command};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, TryLockError},
    time::Duration,
};
use tauri::Emitter;

/// One archive to download.
pub(crate) struct Part {
    /// Folder below `addons`, also the name ESP-IDF uses for the tool.
    name: &'static str,
    version: &'static str,
    url: &'static str,
    sha256: &'static str,
    bytes: u64,
    /// The program inside the unpacked archive.
    program: &'static str,
}

struct Addon {
    id: &'static str,
    parts: &'static [&'static Part],
}

pub(crate) const QEMU_XTENSA: Part = Part {
    name: "qemu-xtensa",
    version: "esp_develop_9.2.2_20260417",
    url: "https://github.com/espressif/qemu/releases/download/esp-develop-9.2.2-20260417/qemu-xtensa-softmmu-esp_develop_9.2.2_20260417-x86_64-w64-mingw32.tar.xz",
    sha256: "3c483d77f5350a568df1faf4d8dbc82c95d6bc2b826d0d4be910485e0a68ca2a",
    bytes: 35_996_720,
    program: "qemu/bin/qemu-system-xtensa.exe",
};

pub(crate) const QEMU_RISCV: Part = Part {
    name: "qemu-riscv32",
    version: "esp_develop_9.2.2_20260417",
    url: "https://github.com/espressif/qemu/releases/download/esp-develop-9.2.2-20260417/qemu-riscv32-softmmu-esp_develop_9.2.2_20260417-x86_64-w64-mingw32.tar.xz",
    sha256: "697aa4800a1f52be0b1693b30e22a684f7ea93c46c489e619384cae7b0e9b87b",
    bytes: 38_496_020,
    program: "qemu/bin/qemu-system-riscv32.exe",
};

pub(crate) const CLANGD: Part = Part {
    name: "esp-clangd",
    version: "esp-22.1.4_20260825",
    url: "https://github.com/espressif/llvm-project/releases/download/esp-22.1.4_20260825/clangd-esp-22.1.4_20260825-x86_64-w64-mingw32.tar.xz",
    sha256: "b97a556c4c9db48bfa12c3822df97f3ebab1a595eaeb074e58b05b74e6d1a691",
    bytes: 15_000_000,
    program: "esp-clangd/bin/clangd.exe",
};

const ADDONS: &[Addon] = &[
    Addon { id: "simulator", parts: &[&QEMU_XTENSA, &QEMU_RISCV] },
    Addon { id: "clangd", parts: &[&CLANGD] },
];

static INSTALL: Mutex<()> = Mutex::new(());

/// `<tools folder>/addons`.
fn home() -> Result<PathBuf, String> {
    std::env::var_os("CORE_STUDIO_TOOLCHAIN")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA").map(|path| PathBuf::from(path).join("ch.corestudio.desktop").join("toolchain"))
        })
        .map(|folder| folder.join("addons"))
        .ok_or_else(|| "Der Werkzeugordner wurde nicht gefunden.".into())
}

fn folder(home: &Path, part: &Part) -> PathBuf {
    home.join(format!("{}-{}", part.name, part.version))
}

/// The newest copy of a tool that ESP-IDF installed, below `<tools>/<name>/<version>/`.
fn in_idf_tools(tools: &Path, part: &Part) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(tools.join(part.name))
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path().join(part.program))
        .filter(|program| program.is_file())
        .collect();
    found.sort();
    found.pop()
}

/// Where the program is, if it is installed.
pub(crate) fn program(part: &Part) -> Option<PathBuf> {
    let own = home().ok().map(|home| folder(&home, part).join(part.program));
    own.filter(|program| program.is_file()).or_else(|| {
        let idf = std::env::var_os("IDF_TOOLS_PATH")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("USERPROFILE").map(|path| PathBuf::from(path).join(".espressif")))?;
        in_idf_tools(&idf.join("tools"), part)
    })
}

#[derive(Serialize)]
pub struct AddonStatus {
    id: &'static str,
    ready: bool,
    /// What is still to be downloaded.
    bytes: u64,
}

#[tauri::command]
pub fn addon_status() -> Vec<AddonStatus> {
    ADDONS
        .iter()
        .map(|addon| {
            let missing: Vec<_> = addon.parts.iter().filter(|part| program(part).is_none()).collect();
            AddonStatus { id: addon.id, ready: missing.is_empty(), bytes: missing.iter().map(|part| part.bytes).sum() }
        })
        .collect()
}

/// A program of Windows itself, never one that happens to be first in PATH.
fn system(name: &str) -> std::process::Command {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    hidden_command(PathBuf::from(root).join("System32").join(name).into())
}

fn check_sum(file: &Path, expected: &str) -> Result<(), String> {
    // The archives are small enough to be read at once.
    let hash = Sha256::digest(fs::read(file).map_err(describe)?);
    let actual: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();
    if actual == expected {
        Ok(())
    } else {
        Err("Die heruntergeladene Datei hat eine falsche Prüfsumme und wurde nicht verwendet.".into())
    }
}

/// Unpacks a checked archive. A half unpacked folder never ends up in the place of the tool.
fn unpack(home: &Path, part: &Part, archive: &Path) -> Result<(), String> {
    check_sum(archive, part.sha256)?;
    let staging = tempfile::tempdir_in(home).map_err(describe)?;
    let output = system("tar.exe").arg("-xf").arg(archive).arg("-C").arg(staging.path()).output().map_err(describe)?;
    if !output.status.success() {
        return Err(format!("Entpacken fehlgeschlagen. {}", String::from_utf8_lossy(&output.stderr)));
    }
    if !staging.path().join(part.program).is_file() {
        return Err("Im heruntergeladenen Archiv fehlt das Programm.".into());
    }
    let target = folder(home, part);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(describe)?;
    }
    fs::rename(staging.path(), target).map_err(describe)
}

fn download(home: &Path, part: &Part, progress: &dyn Fn(u64)) -> Result<(), String> {
    let temp = tempfile::tempdir_in(home).map_err(describe)?;
    let archive = temp.path().join("download.tar.xz");
    let mut child = system("curl.exe")
        .args(["--fail", "--location", "--silent", "--show-error", "--proto", "=https", "--proto-redir", "=https"])
        .arg("--output")
        .arg(&archive)
        .arg(part.url)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(describe)?;
    while child.try_wait().map_err(describe)?.is_none() {
        std::thread::sleep(Duration::from_millis(300));
        progress(fs::metadata(&archive).map_or(0, |data| data.len()));
    }
    let output = child.wait_with_output().map_err(describe)?;
    if !output.status.success() {
        return Err(format!(
            "Der Download ist fehlgeschlagen. Prüfe die Internetverbindung. {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    unpack(home, part, &archive)
}

fn install(id: &str, progress: &dyn Fn(u64, u64)) -> Result<(), String> {
    let addon = ADDONS.iter().find(|addon| addon.id == id).ok_or("Dieses Zusatzprogramm gibt es nicht.")?;
    let _guard = match INSTALL.try_lock() {
        Ok(guard) => guard,
        Err(TryLockError::WouldBlock) => return Err("Es läuft bereits ein Download.".into()),
        Err(TryLockError::Poisoned(error)) => error.into_inner(),
    };
    let home = home()?;
    fs::create_dir_all(&home).map_err(describe)?;
    let missing: Vec<_> = addon.parts.iter().filter(|part| program(part).is_none()).collect();
    let total = missing.iter().map(|part| part.bytes).sum();
    let mut before = 0;
    for part in missing {
        download(&home, part, &|bytes| progress(before + bytes.min(part.bytes), total))?;
        before += part.bytes;
    }
    Ok(())
}

/// Downloads one helper. Sends the percentage as event `addon`.
#[tauri::command]
pub async fn install_addon(app: tauri::AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        install(&id, &|done, total| {
            let _ = app.emit("addon", done * 100 / total.max(1));
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_newest_tool_of_an_idf_installation() {
        let tools = tempfile::tempdir().unwrap();
        assert!(in_idf_tools(tools.path(), &QEMU_XTENSA).is_none());
        for version in ["esp_develop_9.0.0_20240606", "esp_develop_9.2.2_20260417"] {
            let program = tools.path().join("qemu-xtensa").join(version).join(QEMU_XTENSA.program);
            fs::create_dir_all(program.parent().unwrap()).unwrap();
            fs::write(program, b"exe").unwrap();
        }
        fs::create_dir_all(tools.path().join("qemu-xtensa/zzz_leer")).unwrap();
        let found = in_idf_tools(tools.path(), &QEMU_XTENSA).unwrap();
        assert!(found.to_string_lossy().contains("20260417"));
    }

    #[test]
    fn a_file_with_a_wrong_sum_is_refused() {
        let home = tempfile::tempdir().unwrap();
        let archive = home.path().join("download.tar.xz");
        fs::write(&archive, b"etwas anderes").unwrap();
        assert!(unpack(home.path(), &CLANGD, &archive).unwrap_err().contains("Prüfsumme"));
        assert!(!folder(home.path(), &CLANGD).exists());
    }

    #[test]
    fn every_addon_comes_over_https_with_a_sum() {
        for part in ADDONS.iter().flat_map(|addon| addon.parts) {
            assert!(part.url.starts_with("https://github.com/espressif/"));
            assert_eq!(part.sha256.len(), 64);
            assert!(part.bytes > 1_000_000);
        }
        assert!(install("gibt-es-nicht", &|_, _| ()).is_err());
    }

    /// Loads clangd for real (15 MB): `cargo test -- --ignored real_addon`.
    #[test]
    #[ignore]
    fn real_addon_download() {
        install("clangd", &|done, total| eprint!("\r{done}/{total}")).unwrap();
        let clangd = program(&CLANGD).expect("clangd fehlt nach der Installation");
        let output = hidden_command(clangd.into()).arg("--version").output().unwrap();
        assert!(String::from_utf8_lossy(&output.stdout).contains("clangd version"));
    }
}
