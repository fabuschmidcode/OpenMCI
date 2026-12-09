// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{
    arduino::{cli_version_in, compile_in, flash_compiled_in, installed_core_version_in, serial_ports},
    copy_project_files, describe, sketch_path, BuildResult,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

pub fn archive_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("Firmware-Builds"))
        .map_err(|error| error.to_string())
}

#[derive(Deserialize, PartialEq, Serialize)]
struct Artifact {
    file: String,
    bytes: u64,
    sha256: String,
}

#[derive(Serialize)]
struct Manifest<'a> {
    schema_version: u8,
    built_at_unix_ms: u128,
    original_sketch: &'a Path,
    snapshot_sketch: &'a Path,
    fqbn: &'a str,
    framework: &'static str,
    platform_version: Option<String>,
    arduino_cli_version: serde_json::Value,
    tool_environment: &'a str,
    /// Build profile, empty for the normal build.
    #[serde(skip_serializing_if = "str::is_empty")]
    profile: &'a str,
    /// Bound library versions.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    libraries: std::collections::BTreeMap<String, String>,
    artifacts: Vec<Artifact>,
}

pub struct ArchivedBuild {
    pub sketch: PathBuf,
    pub artifacts: PathBuf,
    inventory: Vec<Artifact>,
    /// Tool environment the build was made with; flashing uses the same one.
    pub env: crate::toolchain::ArduinoEnv,
    /// Board the build is for, e.g. `esp32:esp32:XIAO_ESP32S3` or `esp-idf:esp32s3`.
    pub fqbn: String,
}

#[derive(Clone, PartialEq, Eq)]
struct UsbIdentity {
    vid: String,
    pid: String,
    serial: String,
}

fn usb_identity(port: &crate::SerialPort) -> Option<UsbIdentity> {
    let usb_number = |field| {
        let value = port.properties.get(field)?.trim().to_ascii_lowercase();
        let value = value.strip_prefix("0x").unwrap_or(&value);
        u16::from_str_radix(value, 16)
            .ok()
            .map(|number| format!("{number:04x}"))
    };
    let serial = port.properties.get("serialNumber")?.trim();
    (!serial.is_empty()).then_some(UsbIdentity {
        vid: usb_number("vid")?,
        pid: usb_number("pid")?,
        serial: serial.to_owned(),
    })
}

pub fn matching_port(
    original: &crate::SerialPort,
    ports: Vec<crate::SerialPort>,
) -> Option<crate::SerialPort> {
    let identity = usb_identity(original)?;
    let mut matches = ports
        .into_iter()
        .filter(|port| usb_identity(port).as_ref() == Some(&identity));
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

fn journal_path(archive: &Path, port: &crate::SerialPort) -> Option<PathBuf> {
    let id = usb_identity(port)?;
    let hash: String = Sha256::digest(format!("{}:{}:{}", id.vid, id.pid, id.serial).as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Some(archive.join("uploads").join(hash))
}

pub fn record_upload(
    archive: &Path,
    port: &crate::SerialPort,
    build: &ArchivedBuild,
) -> Result<(), String> {
    let Some(record) = journal_path(archive, port) else {
        return Ok(());
    };
    let folder = record.parent().ok_or("Ungültiger Firmware-Speicher.")?;
    let id = build
        .artifacts
        .parent()
        .and_then(Path::file_name)
        .and_then(|name| name.to_str())
        .ok_or("Ungültiger Firmware-Build.")?;
    fs::create_dir_all(folder).map_err(describe)?;
    crate::write_atomic(&record, folder, id.as_bytes())
}

fn last_upload(archive: &Path, port: &crate::SerialPort) -> Result<Option<String>, String> {
    let Some(record) = journal_path(archive, port) else {
        return Ok(None);
    };
    match fs::read_to_string(record) {
        Ok(id) if valid_build_id(&id) => Ok(Some(id)),
        Ok(_) => Err("Ungültiger Eintrag im Firmware-Speicher.".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(describe(error)),
    }
}

fn valid_build_id(id: &str) -> bool {
    let Some((timestamp, unique)) = id.split_once("-.tmp") else {
        return false;
    };
    !timestamp.is_empty()
        && timestamp.bytes().all(|byte| byte.is_ascii_digit())
        && !unique.is_empty()
        && unique.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

#[derive(Deserialize)]
struct RestoreManifest {
    schema_version: u8,
    snapshot_sketch: PathBuf,
    fqbn: String,
    #[serde(default)]
    tool_environment: Option<String>,
    artifacts: Vec<Artifact>,
}

fn load_archived(archive: &Path, id: &str) -> Result<ArchivedBuild, String> {
    if !valid_build_id(id) {
        return Err("Ungültiger Eintrag im Firmware-Speicher.".into());
    }
    let folder = archive.join(id);
    let manifest: RestoreManifest =
        serde_json::from_slice(&fs::read(folder.join("manifest.json")).map_err(describe)?)
            .map_err(|error| error.to_string())?;
    let idf = manifest.fqbn.starts_with("esp-idf:");
    if manifest.schema_version != 1
        || manifest.artifacts.is_empty()
        || manifest
            .snapshot_sketch
            .components()
            .any(|entry| !matches!(entry, std::path::Component::Normal(_)))
        || manifest.artifacts.iter().any(|artifact| {
            // Arduino builds are flat, ESP-IDF keeps its images in subfolders.
            let fields: Vec<_> = Path::new(&artifact.file).components().collect();
            fields.is_empty()
                || (fields.len() > 1 && !idf)
                || fields.iter().any(|field| !matches!(field, std::path::Component::Normal(_)))
        })
    {
        return Err("Ungültiges Manifest für die Firmware-Wiederherstellung.".into());
    }
    let build = ArchivedBuild {
        sketch: folder.join(manifest.snapshot_sketch),
        artifacts: folder.join("artifacts"),
        inventory: manifest.artifacts,
        // ESP-IDF builds are flashed with esptool and need no Arduino environment.
        env: if idf {
            crate::toolchain::standard()
        } else {
            crate::toolchain::env_by_name(manifest.tool_environment.as_deref())?
        },
        fqbn: manifest.fqbn,
    };
    if !idf {
        sketch_path(&build.sketch)?;
        if !build.sketch.is_file() {
            return Err("Die archivierte Sketch-Datei fehlt.".into());
        }
    }
    build.verify()?;
    Ok(build)
}

#[derive(Deserialize)]
struct ListedManifest {
    built_at_unix_ms: u64,
    original_sketch: PathBuf,
    fqbn: String,
    #[serde(default)]
    platform_version: Option<String>,
    #[serde(default)]
    profile: String,
    #[serde(default)]
    libraries: std::collections::BTreeMap<String, String>,
    artifacts: Vec<Artifact>,
}

#[derive(Serialize)]
pub struct BuildInfo {
    id: String,
    /// Seconds since 1970.
    built_at: u64,
    sketch: PathBuf,
    fqbn: String,
    platform_version: Option<String>,
    profile: String,
    libraries: std::collections::BTreeMap<String, String>,
    artifacts: Vec<Artifact>,
    /// Last confirmed upload of at least one device.
    uploaded: bool,
}

fn builds(archive: &Path) -> io::Result<Vec<BuildInfo>> {
    let uploads = uploaded_ids(archive)?;
    let entries = match fs::read_dir(archive) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry?;
        let Ok(id) = entry.file_name().into_string() else {
            continue;
        };
        // A damaged entry must not hide the others.
        let manifest = fs::read(entry.path().join("manifest.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<ListedManifest>(&bytes).ok());
        if let (true, Some(manifest)) = (valid_build_id(&id), manifest) {
            found.push(BuildInfo {
                uploaded: uploads.contains(&id),
                id,
                built_at: manifest.built_at_unix_ms / 1000,
                sketch: manifest.original_sketch,
                fqbn: manifest.fqbn,
                platform_version: manifest.platform_version,
                profile: manifest.profile,
                libraries: manifest.libraries,
                artifacts: manifest.artifacts,
            });
        }
    }
    found.sort_by(|left, right| right.built_at.cmp(&left.built_at).then_with(|| right.id.cmp(&left.id)));
    Ok(found)
}

/// Builds that are the last confirmed upload of a device.
fn uploaded_ids(archive: &Path) -> io::Result<std::collections::HashSet<String>> {
    let mut ids = std::collections::HashSet::new();
    match fs::read_dir(archive.join("uploads")) {
        Ok(records) => {
            for record in records {
                ids.insert(fs::read_to_string(record?.path())?);
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok(ids)
}

#[tauri::command]
pub async fn list_builds(app: tauri::AppHandle) -> Result<Vec<BuildInfo>, String> {
    let archive = archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || builds(&archive).map_err(describe))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Partition {
    label: String,
    /// "app" or "data".
    kind: &'static str,
    offset: u32,
    size: u32,
}

/// Entries of an ESP32 partition table image.
fn parse_partitions(bytes: &[u8]) -> Vec<Partition> {
    bytes
        .as_chunks::<32>()
        .0
        .iter()
        .take_while(|entry| entry[..2] == [0xAA, 0x50])
        .map(|entry| {
            let number = |at: usize| u32::from_le_bytes([entry[at], entry[at + 1], entry[at + 2], entry[at + 3]]);
            let label = &entry[12..28];
            let end = label.iter().position(|byte| *byte == 0).unwrap_or(label.len());
            Partition {
                label: String::from_utf8_lossy(&label[..end]).into(),
                kind: if entry[2] == 0 { "app" } else { "data" },
                offset: number(4),
                size: number(8),
            }
        })
        .collect()
}

#[derive(Serialize)]
pub struct BuildDetails {
    log: String,
    partitions: Vec<Partition>,
}

/// Build output and partition table of an archived build.
#[tauri::command]
pub fn build_details(app: tauri::AppHandle, id: String) -> Result<BuildDetails, String> {
    let folder = archive_root(&app)?.join(&id);
    if !valid_build_id(&id) || !folder.is_dir() {
        return Err("Diesen Build gibt es nicht mehr.".into());
    }
    let log = fs::read(folder.join("build.log")).unwrap_or_default();
    let mut partitions = Vec::new();
    for entry in fs::read_dir(folder.join("artifacts")).map_err(describe)?.flatten() {
        if entry.file_name().to_string_lossy().ends_with(".partitions.bin") {
            partitions = parse_partitions(&fs::read(entry.path()).map_err(describe)?);
        }
    }
    Ok(BuildDetails { log: String::from_utf8_lossy(&log).into(), partitions })
}

/// Shows the folder of an archived build in the Explorer.
#[tauri::command]
pub fn reveal_build(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let folder = archive_root(&app)?.join(&id);
    if !valid_build_id(&id) || !folder.is_dir() {
        return Err("Diesen Build gibt es nicht mehr.".into());
    }
    std::process::Command::new("explorer").arg(folder).spawn().map(|_| ()).map_err(describe)
}

/// Flashes an earlier build again. The archived files are checked before.
#[tauri::command]
pub async fn flash_archived_build(
    app: tauri::AppHandle,
    id: String,
    port: crate::SerialPort,
    live: tauri::State<'_, std::sync::Arc<crate::live::Sessions>>,
) -> Result<BuildResult, String> {
    let archive = archive_root(&app)?;
    let live = live.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        live.exclusive(|| {
            let build = load_archived(&archive, &id)?;
            let start = BuildResult { success: true, stdout: String::new(), stderr: String::new() };
            crate::flash_build(start, Some(build), &port, &archive, false)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Opens the debugger of the board package in a console of its own. It needs a JTAG connection,
/// e.g. the built-in one of the ESP32-S3, and the same build on the chip.
#[tauri::command]
pub async fn debug_archived_build(app: tauri::AppHandle, id: String, port: crate::SerialPort) -> Result<(), String> {
    let archive = archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let build = load_archived(&archive, &id)?;
        if !build.fqbn.starts_with("esp32:") {
            return Err("Der Debugger läuft nur mit ESP32-Builds aus Arduino.".into());
        }
        let mut command = crate::arduino::arduino_cli_in(&build.env);
        command.args(["debug", "--fqbn", &build.fqbn, "--port", &port.address, "--input-dir"]);
        command.arg(&build.artifacts).arg(&build.sketch);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x10);
        }
        let mut child = command.spawn().map_err(describe)?;
        std::thread::sleep(std::time::Duration::from_secs(3));
        match child.try_wait().map_err(describe)? {
            Some(_) => Err("Der Debugger hat sich sofort wieder beendet. Prüfe, ob das Board JTAG über USB kann und eingesteckt ist.".into()),
            None => Ok(()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn firmware_recovery(
    app: tauri::AppHandle,
    port: crate::SerialPort,
) -> Result<Option<String>, String> {
    let archive = archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if matching_port(&port, serial_ports()?).is_none() {
            return Ok(None);
        }
        let Some(id) = last_upload(&archive, &port)? else {
            return Ok(None);
        };
        load_archived(&archive, &id)?;
        Ok(Some(id))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn restore_uploaded_firmware(
    app: tauri::AppHandle,
    port: crate::SerialPort,
    build_id: String,
    live: tauri::State<'_, std::sync::Arc<crate::live::Sessions>>,
) -> Result<BuildResult, String> {
    let archive = archive_root(&app)?;
    let live = live.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        live.exclusive(|| {
            let current = matching_port(&port, serial_ports()?)
                .ok_or("Das ursprüngliche USB-Gerät ist nicht eindeutig erreichbar.")?;
            if last_upload(&archive, &current)?.as_deref() != Some(build_id.as_str()) {
                return Err(
                    "Der letzte bestätigte Upload für dieses Gerät hat sich geändert.".into(),
                );
            }
            load_archived(&archive, &build_id)?.flash(&current)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn describe_artifact(file: &Path) -> io::Result<Artifact> {
    let mut digest = Sha256::new();
    let mut input = File::open(file)?;
    let mut buffer = [0; 8192];
    let mut bytes = 0;
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
        bytes += count as u64;
    }
    let sha256 = digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let file = file
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Ungültiger Artefaktname."))?;
    Ok(Artifact {
        file: file.to_owned(),
        bytes,
        sha256,
    })
}

impl ArchivedBuild {
    /// Writes the images to the board with the tool that fits the framework.
    pub fn flash(&self, port: &crate::SerialPort) -> Result<BuildResult, String> {
        match self.fqbn.strip_prefix("esp-idf:") {
            Some(chip) => crate::idf::flash(chip, port, &self.artifacts),
            None => flash_compiled_in(&self.env, &self.sketch, port, &self.fqbn, &self.artifacts),
        }
    }

    pub fn verify(&self) -> Result<(), String> {
        for expected in &self.inventory {
            let actual = describe_artifact(&self.artifacts.join(&expected.file));
            if !matches!(actual, Ok(actual) if actual.bytes == expected.bytes && actual.sha256 == expected.sha256) {
                return Err(format!(
                    "Das Firmware-Artefakt «{}» fehlt oder wurde verändert.",
                    expected.file
                ));
            }
        }
        Ok(())
    }
}

fn store_artifacts(build: &Path, archive: &Path) -> io::Result<Vec<Artifact>> {
    fs::create_dir(archive)?;
    let mut artifacts = Vec::new();
    for entry in fs::read_dir(build)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_file()
            && (matches!(
                path.extension().and_then(|ext| ext.to_str()),
                Some("bin" | "hex" | "elf" | "map" | "eep" | "uf2")
            ) || entry.file_name() == "build.options.json")
        {
            let target = archive.join(entry.file_name());
            fs::copy(path, &target)?;
            artifacts.push(describe_artifact(&target)?);
        }
    }
    if !artifacts.iter().any(|entry| {
        entry.bytes > 0
            && (entry.file.ends_with(".bin")
                || entry.file.ends_with(".hex")
                || entry.file.ends_with(".uf2"))
    }) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Kein flashbares Build-Artefakt gefunden.",
        ));
    }
    artifacts.sort_by(|left, right| left.file.cmp(&right.file));
    Ok(artifacts)
}

/// How an Arduino sketch is compiled, with the settings of its project applied.
pub(crate) struct ArduinoPlan {
    settings: crate::ProjectSettings,
    pub fqbn: String,
    pub arguments: Vec<std::ffi::OsString>,
    pub libraries: Vec<PathBuf>,
    pub env: crate::toolchain::ArduinoEnv,
}

impl ArduinoPlan {
    pub fn new(folder: &Path, fqbn: &str) -> Result<Self, String> {
        let settings = crate::read_settings(folder)?;
        if settings.framework == crate::Framework::EspIdf {
            return Err("Dieses Ziel ist als ESP-IDF-Projekt markiert und wird nicht mit Arduino gebaut.".into());
        }
        crate::profile::check(&settings)?;
        let fqbn = crate::profile::effective_fqbn(&settings, fqbn);
        let arguments = crate::profile::selected(&settings)?
            .map(|profile| crate::profile::arguments(&profile, &fqbn))
            .unwrap_or_default();
        let libraries = crate::profile::bound_libraries(&settings)?;
        let env = crate::toolchain::select_env(
            settings.arduino_tools.get(crate::arduino::core_id(&fqbn)),
            crate::toolchain::arduino_envs(),
            |env| crate::arduino::installed_versions_in(env, &fqbn),
        )?;
        Ok(Self { settings, fqbn, arguments, libraries, env })
    }
}

pub fn build_and_archive(
    archive: &Path,
    path: PathBuf,
    fqbn: &str,
) -> Result<(BuildResult, Option<ArchivedBuild>), String> {
    let folder = sketch_path(&path)?;
    if !path.is_file() {
        return Err("Die Sketch-Datei fehlt.".into());
    }
    let file = path.file_name().ok_or("Ungültiger Sketchname.")?;
    let name = folder.file_name().ok_or("Ungültiger Sketchordner.")?;
    let source_parent = Path::new("source").join(name);
    let snapshot_sketch = source_parent.join(file);

    fs::create_dir_all(archive).map_err(describe)?;
    let staging = tempfile::tempdir_in(archive).map_err(describe)?;
    let snapshot_folder = staging.path().join(&source_parent);
    let source_folder = folder.canonicalize().map_err(describe)?;
    if staging
        .path()
        .canonicalize()
        .map_err(describe)?
        .starts_with(source_folder)
    {
        return Err("Der Firmware-Speicher liegt innerhalb des Sketchordners.".into());
    }
    fs::create_dir_all(&snapshot_folder).map_err(describe)?;
    copy_project_files(folder, &snapshot_folder).map_err(describe)?;
    let plan = ArduinoPlan::new(&snapshot_folder, fqbn)?;
    let ArduinoPlan { settings, fqbn, arguments, libraries, env } = plan;
    let fqbn = fqbn.as_str();
    let build_dir = tempfile::tempdir().map_err(describe)?;
    let mut result = compile_in(
        &env,
        staging.path().join(&snapshot_sketch),
        fqbn,
        Some(build_dir.path()),
        &arguments,
        &libraries,
    )?;
    let snapshot_display = snapshot_folder.to_string_lossy();
    let original_display = folder.to_string_lossy();
    result.stdout = result
        .stdout
        .replace(snapshot_display.as_ref(), original_display.as_ref());
    result.stderr = result
        .stderr
        .replace(snapshot_display.as_ref(), original_display.as_ref());
    if !result.success {
        return Ok((result, None));
    }

    let artifacts =
        store_artifacts(build_dir.path(), &staging.path().join("artifacts")).map_err(describe)?;
    let built_at_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let core = fqbn.split(':').take(2).collect::<Vec<_>>().join(":");
    let manifest = Manifest {
        schema_version: 1,
        built_at_unix_ms,
        original_sketch: &path,
        snapshot_sketch: &snapshot_sketch,
        fqbn,
        framework: "arduino",
        platform_version: installed_core_version_in(&env, &core)?,
        arduino_cli_version: serde_json::from_str(&cli_version_in(&env)?)
            .map_err(|error| error.to_string())?,
        tool_environment: &env.name,
        profile: &settings.active_profile,
        libraries: settings.libraries.clone(),
        artifacts,
    };
    let destination = finish_archive(archive, staging, &manifest, &mut result)?;
    Ok((
        result,
        Some(ArchivedBuild {
            sketch: destination.join(&snapshot_sketch),
            artifacts: destination.join("artifacts"),
            inventory: manifest.artifacts,
            fqbn: fqbn.to_owned(),
            env,
        }),
    ))
}

/// Writes manifest and log into the staging folder and moves it into the archive.
fn finish_archive(
    archive: &Path,
    staging: tempfile::TempDir,
    manifest: &Manifest,
    result: &mut BuildResult,
) -> Result<PathBuf, String> {
    let bytes = serde_json::to_vec_pretty(manifest).map_err(|error| error.to_string())?;
    fs::write(staging.path().join("manifest.json"), bytes).map_err(describe)?;
    fs::write(
        staging.path().join("build.log"),
        format!("{}\n{}", result.stdout, result.stderr),
    )
    .map_err(describe)?;
    let unique = staging
        .path()
        .file_name()
        .ok_or("Ungültiger Build-Ordner.")?
        .to_string_lossy();
    let destination = archive.join(format!("{}-{unique}", manifest.built_at_unix_ms));
    fs::rename(staging.path(), &destination).map_err(describe)?;
    result.stdout.push_str(&format!(
        "\nFirmware-Build gespeichert: {}\n",
        destination.display()
    ));
    // A full archive must never turn a successful build into a failure.
    let _ = prune_archive(archive, KEPT_BUILDS);
    Ok(destination)
}

/// Every build stores sources, images and ELF/MAP files, so old ones are removed.
const KEPT_BUILDS: usize = 20;

/// Deletes all but the `keep` newest builds. A build that is the last confirmed upload of a
/// USB device stays, because the recovery after a live test needs it.
fn prune_archive(archive: &Path, keep: usize) -> io::Result<()> {
    let protected = uploaded_ids(archive)?;
    let mut builds = Vec::new();
    for entry in fs::read_dir(archive)? {
        let entry = entry?;
        let Ok(id) = entry.file_name().into_string() else {
            continue;
        };
        let built_at = id
            .split_once("-.tmp")
            .filter(|_| valid_build_id(&id))
            .and_then(|(timestamp, _)| timestamp.parse::<u128>().ok());
        if let (Some(built_at), true) = (built_at, entry.file_type()?.is_dir()) {
            builds.push((built_at, id));
        }
    }
    builds.sort_unstable_by(|left, right| right.cmp(left));
    for (_, id) in builds.into_iter().skip(keep) {
        if !protected.contains(&id) {
            match fs::remove_dir_all(archive.join(id)) {
                // Another build running at the same time was faster.
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                result => result?,
            }
        }
    }
    Ok(())
}

/// Copies the images listed in `flash_args` with their relative paths, plus `flash_args`
/// itself and the ELF/MAP files of the build folder.
fn store_idf_artifacts(build: &Path, archive: &Path) -> io::Result<Vec<Artifact>> {
    let flash_args = fs::read_to_string(build.join("flash_args"))?;
    let mut files = crate::idf::flash_files(&flash_args);
    if files.is_empty() {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "flash_args nennt keine Abbilder."));
    }
    files.push("flash_args".into());
    for entry in fs::read_dir(build)? {
        let path = entry?.path();
        if matches!(path.extension().and_then(|ext| ext.to_str()), Some("elf" | "map")) {
            files.push(path.file_name().unwrap().to_string_lossy().into_owned());
        }
    }
    let mut artifacts = Vec::new();
    for file in files {
        if Path::new(&file)
            .components()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
        {
            return Err(io::Error::new(io::ErrorKind::InvalidData, format!("Ungültiger Pfad «{file}».")));
        }
        let target = archive.join(&file);
        fs::create_dir_all(target.parent().unwrap())?;
        fs::copy(build.join(&file), &target)?;
        let mut artifact = describe_artifact(&target)?;
        artifact.file = file;
        artifacts.push(artifact);
    }
    Ok(artifacts)
}

/// Files ESP-IDF writes next to the sources. They stay in the work folder between two builds.
const IDF_GENERATED: &[&str] = &["sdkconfig", "sdkconfig.old", "dependencies.lock", "managed_components"];
/// Folders of a project that do not belong to its sources.
const IDF_SKIPPED: &[&str] = &["build", ".git"];
/// Every work folder holds a complete build of some 100 MB.
const KEPT_IDF_WORK: usize = 4;
static IDF_BUILD: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Makes `target` equal to `source`. Files that did not change are left alone, because ESP-IDF
/// compiles every file again whose time has changed.
pub(crate) fn mirror_idf_project(source: &Path, target: &Path, top: bool) -> io::Result<()> {
    fs::create_dir_all(target)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if !(top && IDF_SKIPPED.iter().any(|name| entry.file_name() == *name)) {
            entries.push((entry.file_name(), entry.file_type()?));
        }
    }
    for old in fs::read_dir(target)? {
        let old = old?;
        let same = entries.iter().any(|(name, kind)| *name == old.file_name() && old.file_type().is_ok_and(|old| old.is_dir() == kind.is_dir()));
        if same || (top && IDF_GENERATED.iter().any(|name| old.file_name() == *name)) {
            continue;
        }
        if old.file_type()?.is_dir() {
            fs::remove_dir_all(old.path())?;
        } else {
            fs::remove_file(old.path())?;
        }
    }
    for (name, kind) in entries {
        let (from, to) = (source.join(&name), target.join(&name));
        if kind.is_dir() {
            mirror_idf_project(&from, &to, false)?;
        } else if kind.is_file() {
            let bytes = fs::read(&from)?;
            if fs::read(&to).ok().as_ref() != Some(&bytes) {
                fs::write(&to, bytes)?;
            }
        } else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Der Ordner enthält eine Verknüpfung."));
        }
    }
    Ok(())
}

/// Folder in which this project is built again and again, so that only changed files are compiled.
pub(crate) fn idf_work_folder(archive: &Path, root: &Path, chip: &str, install: &Path) -> PathBuf {
    work_folder(archive, "idf", &format!("{}|{chip}|{}", root.display(), install.display()))
}

/// A folder of its own for everything with the same `key`, next to the archive.
pub(crate) fn work_folder(archive: &Path, kind: &str, key: &str) -> PathBuf {
    let name: String = Sha256::digest(key.as_bytes()).iter().take(5).map(|byte| format!("{byte:02x}")).collect();
    archive.with_file_name(kind).join(name)
}

/// Removes the work folders that were not used for the longest time.
fn prune_idf_work(work: &Path, keep: usize) -> io::Result<()> {
    let mut folders = Vec::new();
    for entry in fs::read_dir(work)? {
        let entry = entry?;
        let used = fs::metadata(entry.path().join("build/build.ninja")).and_then(|file| file.modified());
        folders.push((used.unwrap_or(UNIX_EPOCH), entry.path()));
    }
    folders.sort_unstable_by(|left, right| right.cmp(left));
    for (_, folder) in folders.into_iter().skip(keep) {
        fs::remove_dir_all(folder)?;
    }
    Ok(())
}

/// Copies the project without its own `build` folder.
fn copy_idf_project(source: &Path, destination: &Path) -> io::Result<()> {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if entry.file_name() == "build" {
            continue;
        }
        let target = destination.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            fs::create_dir(&target)?;
            copy_project_files(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// A finished ESP-IDF build in its work folder. No other one starts while it is in use.
pub(crate) struct IdfBuild {
    _turn: std::sync::MutexGuard<'static, ()>,
    root: PathBuf,
    install: crate::idf::IdfInstall,
    work: PathBuf,
    /// The copy of the project that was built.
    copy: PathBuf,
    pub build_dir: PathBuf,
}

/// Builds an ESP-IDF project with the version from `idfVersion`.
pub(crate) fn build_idf(archive: &Path, project: &Path, chip: &str) -> Result<(BuildResult, IdfBuild), String> {
    let root = crate::idf::project_root(project)
        .ok_or("Kein ESP-IDF-Projekt: Es fehlen CMakeLists.txt oder der Ordner main.")?;
    let name = root.file_name().ok_or("Ungültiger Projektordner.")?;
    let settings = crate::read_settings(&root)?;
    let install = crate::idf::select_install(&settings.idf_version, &crate::idf::idf_installs())?;

    let _turn = IDF_BUILD.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let work = idf_work_folder(archive, &root, chip, &install.path);
    let (copy, build_dir) = (work.join(name), work.join("build"));
    mirror_idf_project(&root, &copy, true).map_err(describe)?;
    let mut result = crate::idf::build(&install, &copy, chip, &build_dir)?;
    let (shown, original) = (copy.to_string_lossy(), root.to_string_lossy());
    // CMake and the compiler write paths with slashes.
    let slashes = (shown.replace('\\', "/"), original.replace('\\', "/"));
    for text in [&mut result.stdout, &mut result.stderr] {
        *text = text.replace(shown.as_ref(), original.as_ref()).replace(&slashes.0, &slashes.1);
    }
    // A configuration that failed half way would also spoil the next build.
    if !result.success && !build_dir.join("build.ninja").is_file() {
        let _ = fs::remove_dir_all(&work);
    }
    Ok((result, IdfBuild { _turn, root, install, work, copy, build_dir }))
}

/// Builds an ESP-IDF project and archives the images.
pub fn build_and_archive_idf(
    archive: &Path,
    project: &Path,
    chip: &str,
) -> Result<(BuildResult, Option<ArchivedBuild>), String> {
    let (mut result, build) = build_idf(archive, project, chip)?;
    if !result.success {
        return Ok((result, None));
    }
    let IdfBuild { _turn, root, install, work, copy, build_dir } = build;
    let source_parent = Path::new("source").join(root.file_name().ok_or("Ungültiger Projektordner.")?);
    fs::create_dir_all(archive).map_err(describe)?;
    let staging = tempfile::tempdir_in(archive).map_err(describe)?;
    let snapshot = staging.path().join(&source_parent);
    fs::create_dir_all(&snapshot).map_err(describe)?;
    copy_idf_project(&copy, &snapshot).map_err(describe)?;
    let artifacts = store_idf_artifacts(&build_dir, &staging.path().join("artifacts")).map_err(describe)?;
    let _ = prune_idf_work(work.parent().unwrap(), KEPT_IDF_WORK);
    let fqbn = format!("esp-idf:{chip}");
    let tool = install.path.to_string_lossy();
    let manifest = Manifest {
        schema_version: 1,
        built_at_unix_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_millis(),
        original_sketch: &root,
        snapshot_sketch: &source_parent,
        fqbn: &fqbn,
        framework: "esp-idf",
        platform_version: Some(install.version.to_string()),
        arduino_cli_version: serde_json::Value::Null,
        tool_environment: &tool,
        profile: "",
        libraries: Default::default(),
        artifacts,
    };
    let destination = finish_archive(archive, staging, &manifest, &mut result)?;
    let build = ArchivedBuild {
        sketch: destination.join(&source_parent),
        artifacts: destination.join("artifacts"),
        inventory: manifest.artifacts,
        env: crate::toolchain::standard(),
        fqbn: fqbn.clone(),
    };
    Ok((result, Some(build)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idf_images_keep_their_folders_and_hashes() {
        let temp = tempfile::tempdir().unwrap();
        let build = temp.path().join("build");
        fs::create_dir_all(build.join("bootloader")).unwrap();
        fs::write(build.join("flash_args"), "--flash_mode dio\n0x0 bootloader/bootloader.bin\n0x10000 blink.bin\n").unwrap();
        fs::write(build.join("bootloader/bootloader.bin"), b"boot").unwrap();
        fs::write(build.join("blink.bin"), b"app").unwrap();
        fs::write(build.join("blink.elf"), b"elf").unwrap();
        fs::write(build.join("ignored.txt"), b"x").unwrap();

        let artifacts = temp.path().join("artifacts");
        let inventory = store_idf_artifacts(&build, &artifacts).unwrap();
        let names: Vec<_> = inventory.iter().map(|a| a.file.as_str()).collect();
        assert_eq!(names, ["bootloader/bootloader.bin", "blink.bin", "flash_args", "blink.elf"]);
        let archived = ArchivedBuild {
            sketch: PathBuf::new(),
            artifacts,
            inventory,
            env: crate::toolchain::standard(),
            fqbn: "esp32:esp32:test".into(),
        };
        assert!(archived.verify().is_ok());
        fs::write(archived.artifacts.join("bootloader/bootloader.bin"), b"evil").unwrap();
        assert!(archived.verify().is_err());

        fs::write(build.join("flash_args"), "0x0 ../outside.bin\n").unwrap();
        assert!(store_idf_artifacts(&build, &temp.path().join("bad")).is_err());
    }

    #[test]
    fn idf_builds_can_be_restored_and_every_build_is_listed() {
        let temp = tempfile::tempdir().unwrap();
        let id = "1700000000000-.tmpIdf1";
        let folder = temp.path().join(id);
        let boot = folder.join("artifacts/bootloader");
        fs::create_dir_all(&boot).unwrap();
        fs::write(boot.join("bootloader.bin"), b"boot").unwrap();
        let mut image = describe_artifact(&boot.join("bootloader.bin")).unwrap();
        image.file = "bootloader/bootloader.bin".into();
        let manifest = |file: &str, fqbn: &str| serde_json::json!({
            "schema_version": 1, "built_at_unix_ms": 1_700_000_000_000_u64, "original_sketch": "C:/x/blink",
            "snapshot_sketch": "source/blink", "fqbn": fqbn, "framework": "esp-idf", "tool_environment": "C:/idf",
            "artifacts": [{"file": file, "bytes": image.bytes, "sha256": image.sha256}],
        });
        let write = |value: serde_json::Value| fs::write(folder.join("manifest.json"), value.to_string()).unwrap();
        write(manifest("bootloader/bootloader.bin", "esp-idf:esp32s3"));
        assert_eq!(load_archived(temp.path(), id).unwrap().fqbn, "esp-idf:esp32s3");
        fs::create_dir(temp.path().join("uploads")).unwrap();
        fs::write(temp.path().join("uploads/abc"), id).unwrap();
        let listed = builds(temp.path()).unwrap();
        assert_eq!((listed.len(), listed[0].built_at, listed[0].uploaded), (1, 1_700_000_000, true));

        for (file, fqbn) in [("../bootloader.bin", "esp-idf:esp32s3"), ("bootloader/bootloader.bin", "esp32:esp32:x")] {
            write(manifest(file, fqbn));
            assert!(load_archived(temp.path(), id).is_err(), "{file}");
        }
        assert!(load_archived(temp.path(), "..").is_err());
        fs::write(folder.join("manifest.json"), "kaputt").unwrap();
        assert!(builds(temp.path()).unwrap().is_empty());
        assert!(builds(&temp.path().join("fehlt")).unwrap().is_empty());
    }

    #[test]
    fn idf_project_copy_leaves_out_the_build_folder() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("blink");
        fs::create_dir_all(project.join("main")).unwrap();
        fs::create_dir_all(project.join("build")).unwrap();
        fs::write(project.join("main/main.c"), b"int x;").unwrap();
        fs::write(project.join("build/big.bin"), b"x").unwrap();
        let copy = temp.path().join("copy");
        fs::create_dir(&copy).unwrap();
        copy_idf_project(&project, &copy).unwrap();
        assert!(copy.join("main/main.c").is_file());
        assert!(!copy.join("build").exists());
    }

    #[test]
    fn missing_idf_installation_stops_before_building() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("blink");
        fs::create_dir_all(project.join("main")).unwrap();
        fs::write(project.join("CMakeLists.txt"), b"").unwrap();
        fs::write(project.join("core-studio.json"), br#"{"version":1,"board":"","pins":{},"framework":"esp-idf","idfVersion":"0.1"}"#).unwrap();
        let error = build_and_archive_idf(&temp.path().join("archive"), &project, "esp32s3")
            .err()
            .unwrap();
        assert!(error.contains("ESP-IDF"), "{error}");
    }

    #[test]
    fn pruning_keeps_the_newest_builds_and_every_recoverable_upload() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path();
        let ids: Vec<String> = (1..=5).map(|age| format!("{}-.tmpAb{age}", 1000 + age)).collect();
        for id in &ids {
            fs::create_dir_all(archive.join(id).join("artifacts")).unwrap();
        }
        // Folders that are not builds: the upload journal, a build in progress and foreign data.
        fs::create_dir(archive.join("uploads")).unwrap();
        fs::write(archive.join("uploads").join("device-a"), &ids[0]).unwrap();
        fs::create_dir(archive.join(".tmpRunning")).unwrap();
        fs::create_dir(archive.join("notizen")).unwrap();
        fs::write(archive.join("1000-.tmpDatei"), "kein Ordner").unwrap();

        prune_archive(archive, 2).unwrap();

        let left = |id: &String| archive.join(id).is_dir();
        assert!(left(&ids[4]) && left(&ids[3]), "the two newest builds stay");
        assert!(!left(&ids[2]) && !left(&ids[1]), "older builds are removed");
        assert!(left(&ids[0]), "the last upload of a device stays restorable");
        for other in ["uploads", ".tmpRunning", "notizen"] {
            assert!(archive.join(other).is_dir());
        }
        assert!(archive.join("1000-.tmpDatei").is_file());

        prune_archive(&archive.join("fehlt"), 2).unwrap_err();
        prune_archive(archive, 0).unwrap();
        assert!(left(&ids[0]) && !left(&ids[4]));
    }

    fn usb_port(address: &str, serial: &str) -> crate::SerialPort {
        crate::SerialPort {
            address: address.into(),
            protocol: "serial".into(),
            label: String::new(),
            hardware_id: String::new(),
            protocol_label: "USB".into(),
            properties: [
                ("vid".into(), "0x303a".into()),
                ("pid".into(), "1001".into()),
                ("serialNumber".into(), serial.into()),
            ]
            .into(),
        }
    }

    #[test]
    fn recovery_follows_unique_usb_identity_and_separates_devices() {
        let archive = tempfile::tempdir().unwrap();
        let first = usb_port("COM2", "first");
        let other = usb_port("COM2", "other");
        let build = ArchivedBuild {
            sketch: PathBuf::new(),
            artifacts: archive.path().join("123-.tmpTest123/artifacts"),
            inventory: vec![],
            env: crate::toolchain::standard(),
            fqbn: "esp32:esp32:test".into(),
        };
        record_upload(archive.path(), &first, &build).unwrap();
        assert_eq!(
            last_upload(archive.path(), &usb_port("COM9", "first"))
                .unwrap()
                .as_deref(),
            Some("123-.tmpTest123")
        );
        assert_eq!(last_upload(archive.path(), &other).unwrap(), None);
        assert_eq!(
            matching_port(&first, vec![other, usb_port("COM9", "first")])
                .unwrap()
                .address,
            "COM9"
        );
        assert!(matching_port(
            &first,
            vec![usb_port("COM7", "first"), usb_port("COM9", "first")]
        )
        .is_none());
        assert!(matching_port(&usb_port("COM2", ""), vec![usb_port("COM2", "")]).is_none());
        assert!(!valid_build_id("../123-.tmpTest123"));
    }

    #[test]
    fn partition_table_is_read_until_its_checksum() {
        let mut image = vec![0xAA, 0x50, 1, 2, 0, 0x90, 0, 0, 0, 0x50, 0, 0];
        image.extend(b"nvs\0\0\0\0\0\0\0\0\0\0\0\0\0");
        image.extend([0; 4]);
        image.extend([0xEB; 32]);
        image.extend([0xFF; 32]);
        let found = parse_partitions(&image);
        assert_eq!(found, [Partition { label: "nvs".into(), kind: "data", offset: 0x9000, size: 0x5000 }]);
        assert!(parse_partitions(&[0xAA, 0x50]).is_empty());
    }

    #[test]
    fn archive_detects_incomplete_and_changed_artifacts() {
        let temp = tempfile::tempdir().unwrap();
        let files = temp.path().join("build");
        fs::create_dir(&files).unwrap();
        fs::write(files.join("Sketch.ino.elf"), b"elf").unwrap();
        assert!(store_artifacts(&files, &temp.path().join("incomplete")).is_err());

        fs::write(files.join("Sketch.ino.hex"), b"abc").unwrap();
        let artifacts = temp.path().join("artifacts");
        let build = ArchivedBuild {
            sketch: PathBuf::new(),
            inventory: store_artifacts(&files, &artifacts).unwrap(),
            artifacts,
            env: crate::toolchain::standard(),
            fqbn: "esp32:esp32:test".into(),
        };
        assert_eq!(
            build.inventory[1].sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(build.verify().is_ok());
        fs::write(build.artifacts.join("Sketch.ino.hex"), b"def").unwrap();
        assert!(build.verify().is_err());
        fs::remove_file(build.artifacts.join("Sketch.ino.hex")).unwrap();
        assert!(build.verify().is_err());
    }

    #[test]
    fn unchanged_files_keep_their_time_when_a_project_is_built_again() {
        let temp = tempfile::tempdir().unwrap();
        let (source, target) = (temp.path().join("a"), temp.path().join("b"));
        fs::create_dir_all(source.join("main")).unwrap();
        fs::create_dir_all(source.join("build")).unwrap();
        for (file, text) in [("main/main.c", "eins"), ("main/alt.c", "alt"), ("CMakeLists.txt", "x"), ("build/x.bin", "x")] {
            fs::write(source.join(file), text).unwrap();
        }
        mirror_idf_project(&source, &target, true).unwrap();
        fs::write(target.join("sdkconfig"), "CONFIG=y").unwrap();
        let time = |file: &str| fs::metadata(target.join(file)).unwrap().modified().unwrap();
        let (main, cmake) = (time("main/main.c"), time("CMakeLists.txt"));
        std::thread::sleep(std::time::Duration::from_millis(50));

        fs::write(source.join("main/main.c"), "zwei").unwrap();
        fs::remove_file(source.join("main/alt.c")).unwrap();
        mirror_idf_project(&source, &target, true).unwrap();
        assert!(time("main/main.c") > main);
        assert_eq!(time("CMakeLists.txt"), cmake);
        assert_eq!(fs::read_to_string(target.join("main/main.c")).unwrap(), "zwei");
        assert!(!target.join("main/alt.c").exists() && !target.join("build").exists());
        assert!(target.join("sdkconfig").exists(), "settings ESP-IDF made stay");
    }

    #[test]
    fn work_folders_differ_and_old_ones_are_removed() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("Firmware-Builds");
        let folder = |project: &str, chip: &str| idf_work_folder(&archive, Path::new(project), chip, Path::new("C:/idf"));
        assert_eq!(folder("C:/a", "esp32"), folder("C:/a", "esp32"));
        assert_ne!(folder("C:/a", "esp32"), folder("C:/a", "esp32s3"));
        assert_ne!(folder("C:/a", "esp32"), folder("C:/b", "esp32"));
        for project in ["C:/a", "C:/b", "C:/c"] {
            fs::create_dir_all(folder(project, "esp32").join("build")).unwrap();
        }
        fs::write(folder("C:/b", "esp32").join("build/build.ninja"), "").unwrap();
        prune_idf_work(&temp.path().join("idf"), 1).unwrap();
        assert!(folder("C:/b", "esp32").exists() && !folder("C:/a", "esp32").exists());
    }

    #[test]
    #[ignore = "Benötigt ein installiertes ESP-IDF"]
    fn real_idf_builds_are_archived_and_failed_ones_are_not() {
        let temp = tempfile::tempdir().unwrap();
        // Blanks and umlauts as in a user's own folder.
        let parent = temp.path().join("Meine Geräte");
        fs::create_dir(&parent).unwrap();
        let project = parent.join("hallo_idf");
        let sketch = crate::create_idf_project(project.clone()).unwrap();
        let main = PathBuf::from(sketch.path);
        let archive = temp.path().join("history");
        for chip in ["esp32s3", "esp32", "esp32c3", "esp32c6"] {
            let start = std::time::Instant::now();
            let (result, build) = build_and_archive_idf(&archive, &project, chip).unwrap();
            assert!(result.success, "{chip}: {}
{}", result.stdout, result.stderr);
            println!("{chip}: {:?}", start.elapsed());
            let build = build.unwrap();
            build.verify().unwrap();
            assert_eq!(build.fqbn, format!("esp-idf:{chip}"));
            let files: Vec<_> = build.inventory.iter().map(|artifact| artifact.file.as_str()).collect();
            for file in ["bootloader/bootloader.bin", "partition_table/partition-table.bin", "hallo_idf.bin", "hallo_idf.elf", "flash_args"] {
                assert!(files.contains(&file), "{chip}: {files:?}");
            }
            let id = build.artifacts.parent().unwrap().file_name().unwrap().to_string_lossy().into_owned();
            assert_eq!(load_archived(&archive, &id).unwrap().fqbn, build.fqbn);
        }
        let start = std::time::Instant::now();
        fs::write(&main, fs::read_to_string(&main).unwrap().replace("Hallo", "Guten Tag")).unwrap();
        let (result, _) = build_and_archive_idf(&archive, &project, "esp32s3").unwrap();
        assert!(result.success, "{}", result.stdout);
        println!("Zweiter Build: {:?}", start.elapsed());
        assert!(start.elapsed().as_secs() < 45, "only the changed file is compiled");
        let before = builds(&archive).unwrap().len();
        fs::write(&main, "void app_main(void) { das_gibt_es_nicht(); }
").unwrap();
        let (result, build) = build_and_archive_idf(&archive, &project, "esp32s3").unwrap();
        assert!(!result.success && build.is_none());
        let output = format!("{}{}", result.stdout, result.stderr);
        assert!(output.contains(&*main.to_string_lossy()) || output.contains("main.c:1"), "{output}");
        assert!(output.contains("das_gibt_es_nicht"), "{output}");
        assert_eq!(builds(&archive).unwrap().len(), before);
        assert!(!project.join("build").exists(), "the project folder stays clean");
        println!("===== Fehlerausgabe =====
{output}");
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und installierte ESP32- und AVR-Cores"]
    fn archives_real_builds_and_excludes_failed_builds() {
        let temp = tempfile::tempdir().unwrap();
        let sketch = crate::create_sketch(temp.path().join("ArchiveTest.ino")).unwrap();
        let path = PathBuf::from(sketch.path);
        let archive = temp.path().join("history");
        let metadata = path.with_file_name("core-studio.json");
        let mut bindings = serde_json::Map::new();
        for board in ["uno", "xiao-esp32s3"] {
            let fqbn = crate::profile_fqbn(board).unwrap();
            bindings.insert(
                crate::arduino::core_id(&fqbn).to_owned(),
                serde_json::to_value(crate::arduino::installed_versions(&fqbn).unwrap()).unwrap(),
            );
            fs::write(
                &metadata,
                serde_json::to_vec(&serde_json::json!({
                    "version": 1, "board": board, "pins": {}, "arduinoTools": bindings
                }))
                .unwrap(),
            )
            .unwrap();
            let (result, build) = build_and_archive(&archive, path.clone(), &fqbn).unwrap();
            assert!(result.success, "{}", result.stderr);
            let build = build.unwrap();
            assert_eq!(fs::read_to_string(&build.sketch).unwrap(), sketch.source);
            assert!(build
                .artifacts
                .parent()
                .unwrap()
                .join("manifest.json")
                .is_file());
            build.verify().unwrap();
            let port = usb_port("COM2", board);
            record_upload(&archive, &port, &build).unwrap();
            let id = last_upload(&archive, &port).unwrap().unwrap();
            let restored = load_archived(&archive, &id).unwrap();
            let restored_fqbn = &restored.fqbn;
            assert_eq!(restored.sketch, build.sketch);
            assert_eq!(restored_fqbn, &fqbn);
        }
        fs::write(&path, "void setup() { invalid_symbol(); }\nvoid loop() {}").unwrap();
        let fqbn = crate::profile_fqbn("uno").unwrap();
        let (result, build) = build_and_archive(&archive, path.clone(), &fqbn).unwrap();
        assert!(!result.success);
        assert!(build.is_none());
        fs::write(&metadata, r#"{"version":1,"board":"uno","pins":{},"arduinoTools":{"arduino:avr":{"cli":"0.0.0","core":"0.0.0"}}}"#).unwrap();
        match build_and_archive(&archive, path, &fqbn) {
            Err(message) => assert!(message.contains("Werkzeugversionen stimmen nicht überein")),
            Ok(_) => panic!("Ein Build mit falschen Werkzeugversionen muss blockiert werden."),
        }
        assert_eq!(fs::read_dir(&archive).unwrap().count(), 3);
    }
}
