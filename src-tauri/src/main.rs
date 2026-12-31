// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod addons;
mod arduino;
mod claude;
mod codehelp;
mod extensions;
mod files;
mod firmware;
mod git;
mod idf;
mod libraries;
mod live;
mod ota;
mod profile;
mod programs;
mod setup;
mod simulator;
mod start;
mod toolchain;

use arduino::{installed_core_version, serial_ports};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

/// What a new sketch starts with. Anything more comes from a template.
const EMPTY_SKETCH: &str = "void setup() {\n\n}\n\nvoid loop() {\n\n}\n";

#[derive(Serialize)]
struct Sketch {
    path: String,
    /// Main sketch (or project folder of ESP-IDF) this file belongs to.
    main: String,
    source: String,
    framework: Framework,
}

#[derive(Serialize)]
struct BuildResult {
    success: bool,
    stdout: String,
    stderr: String,
}

#[derive(Deserialize, Serialize, PartialEq)]
struct SerialPort {
    address: String,
    protocol: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    hardware_id: String,
    #[serde(default)]
    protocol_label: String,
    #[serde(default)]
    properties: std::collections::BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct BoardProfile {
    id: String,
    fqbn: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum PinMode {
    Input,
    Pullup,
    Output,
    Analog,
    Pwm,
    Dac,
    Touch,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
struct PinAssignment {
    mode: PinMode,
    name: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
struct NamedLayout {
    name: String,
    board: String,
    pins: std::collections::BTreeMap<u8, PinAssignment>,
}

/// Build framework of a firmware target. Arduino is the default and is not written to the file,
/// so existing project files stay unchanged.
#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "kebab-case")]
enum Framework {
    #[default]
    Arduino,
    EspIdf,
}

impl Framework {
    fn is_arduino(&self) -> bool {
        *self == Framework::Arduino
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
struct ProjectSettings {
    version: u8,
    board: String,
    pins: std::collections::BTreeMap<u8, PinAssignment>,
    #[serde(default, rename = "xiaoPins")]
    xiao_pins: std::collections::BTreeMap<u8, PinAssignment>,
    #[serde(default)]
    layouts: Vec<NamedLayout>,
    #[serde(default, rename = "activeLayout")]
    active_layout: String,
    #[serde(default, rename = "arduinoTools")]
    arduino_tools: std::collections::BTreeMap<String, arduino::ToolVersions>,
    /// `uid` of the physical device from the local inventory that this sketch belongs to.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    device: String,
    #[serde(default, skip_serializing_if = "Framework::is_arduino")]
    framework: Framework,
    /// Wanted ESP-IDF version, e.g. "5.3" or "5.3.1"; empty takes the newest installation.
    #[serde(default, rename = "idfVersion", skip_serializing_if = "String::is_empty")]
    idf_version: String,
    /// ESP-IDF target chip, e.g. "esp32s3".
    #[serde(default, rename = "idfChip", skip_serializing_if = "String::is_empty")]
    idf_chip: String,
    /// Own build profiles of this sketch; "Debug" and "Release" always exist.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    profiles: Vec<profile::Profile>,
    #[serde(default, rename = "activeProfile", skip_serializing_if = "String::is_empty")]
    active_profile: String,
    /// Chosen board options such as the partition scheme, by board id.
    #[serde(default, rename = "boardOptions", skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    board_options: std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>,
    /// Library versions this sketch is bound to, by name.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    libraries: std::collections::BTreeMap<String, String>,
    /// Interfaces, tasks and further settings of the code generators; only the UI reads them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    generator: Option<serde_json::Value>,
    #[serde(flatten)]
    extensions: std::collections::BTreeMap<String, serde_json::Value>,
}

impl Default for ProjectSettings {
    fn default() -> Self {
        Self {
            version: 1,
            board: String::new(),
            pins: Default::default(),
            xiao_pins: Default::default(),
            layouts: Vec::new(),
            active_layout: String::new(),
            arduino_tools: Default::default(),
            device: String::new(),
            framework: Framework::Arduino,
            idf_version: String::new(),
            idf_chip: String::new(),
            profiles: Vec::new(),
            active_profile: String::new(),
            board_options: Default::default(),
            libraries: Default::default(),
            generator: None,
            extensions: Default::default(),
        }
    }
}

fn devices_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("devices.json"))
        .map_err(|error| error.to_string())
}

fn read_devices(file: &Path) -> Result<Option<serde_json::Value>, String> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("Die Geräteliste ist beschädigt: {error}")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(describe(error)),
    }
}

fn write_devices(
    file: &Path,
    devices: serde_json::Value,
    original: Option<serde_json::Value>,
) -> Result<(), String> {
    if !devices.is_array() {
        return Err("Die Geräteliste muss eine Liste sein.".into());
    }
    if read_devices(file)? != original {
        return Err(
            "Die Geräteliste wurde ausserhalb dieses Fensters geändert. Öffne OpenMCI erneut.".into(),
        );
    }
    let folder = file.parent().ok_or("Ungültiger Speicherort der Geräteliste.")?;
    fs::create_dir_all(folder).map_err(describe)?;
    let mut contents = serde_json::to_vec_pretty(&devices).map_err(|error| error.to_string())?;
    contents.push(b'\n');
    write_atomic(file, folder, &contents)
}

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];

/// Writes a label image chosen in the save dialog. Only PNG data to a .png path is accepted.
#[tauri::command]
fn save_png(path: PathBuf, bytes: Vec<u8>) -> Result<(), String> {
    let is_png_path = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("png"));
    if !path.is_absolute() || !is_png_path {
        return Err("Das Etikett braucht einen vollständigen Pfad mit der Endung .png.".into());
    }
    if !bytes.starts_with(&PNG_SIGNATURE) || bytes.len() > 10 * 1024 * 1024 {
        return Err("Das erzeugte Etikett ist kein gültiges PNG.".into());
    }
    let folder = path.parent().ok_or("Ungültiger Speicherort.")?;
    write_atomic(&path, folder, &bytes)
}

/// Lists the installed printers and prints a label through the Windows driver of a tape printer.
/// The printer name, the tape and the image path reach the script as environment variables only.
#[cfg(windows)]
const PRINT_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  Add-Type -AssemblyName System.Drawing
  if (-not $env:OPENMCI_LABEL) {
    [System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [Console]::Out.WriteLine($_) }
    exit 0
  }
  $image = [System.Drawing.Image]::FromFile($env:OPENMCI_LABEL)
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrinterSettings.PrinterName = $env:OPENMCI_PRINTER
  if (-not $doc.PrinterSettings.IsValid) { throw "Den Drucker «$($env:OPENMCI_PRINTER)» gibt es nicht." }
  $doc.DocumentName = 'OpenMCI Etikett'
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $name = "$($env:OPENMCI_TAPE) mm"
  $known = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -eq $name } | Select-Object -First 1
  if (-not $known) { throw "Der Drucker kennt kein Band mit $name. Wähle eine andere Bandbreite oder speichere das Etikett als PNG." }
  $doc.DefaultPageSettings.PaperSize = $known
  # The tape is as long as the picture plus what the printer cannot print at both ends.
  $lost = $known.Height - $doc.DefaultPageSettings.PrintableArea.Height
  $paper = New-Object System.Drawing.Printing.PaperSize
  $paper.RawKind = $known.RawKind
  $paper.PaperName = $known.PaperName
  $paper.Width = $known.Width
  $paper.Height = [int][Math]::Ceiling($image.Width / 1.8 + $lost)
  $doc.DefaultPageSettings.PaperSize = $paper
  $doc.DefaultPageSettings.Landscape = $true
  $doc.add_PrintPage({
    param($sender, $page)
    $area = $page.Graphics.VisibleClipBounds
    $width = $image.Width / 1.8
    $height = $image.Height / 1.8
    $scale = [Math]::Min(1, [Math]::Min($area.Width / $width, $area.Height / $height))
    $width *= $scale
    $height *= $scale
    $page.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $page.Graphics.DrawImage($image, [single]($area.X + ($area.Width - $width) / 2), [single]($area.Y + ($area.Height - $height) / 2), [single]$width, [single]$height)
    $page.HasMorePages = $false
  })
  $doc.Print()
  $image.Dispose()
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
"#;

/// Runs the print script; without a label it only lists the printers.
#[cfg(windows)]
fn run_print_script(label: Option<(&Path, &str, u32)>) -> Result<String, String> {
    let folder = tempfile::tempdir().map_err(describe)?;
    let script = folder.path().join("etikett.ps1");
    // Windows PowerShell reads a script without a byte order mark in the local code page.
    fs::write(&script, [&[0xEF, 0xBB, 0xBF], PRINT_SCRIPT.as_bytes()].concat()).map_err(describe)?;
    let mut command = hidden_command("powershell.exe".into());
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .env_remove("OPENMCI_LABEL");
    if let Some((image, printer, tape)) = label {
        command
            .env("OPENMCI_LABEL", image)
            .env("OPENMCI_PRINTER", printer)
            .env("OPENMCI_TAPE", tape.to_string());
    }
    let output = command.output().map_err(describe)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if reason.is_empty() { "Der Druck ist fehlgeschlagen.".into() } else { reason })
    }
}

/// Names of the printers installed on this PC.
#[tauri::command]
async fn list_printers() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        let listed = run_print_script(None)?;
        Ok(listed.lines().map(str::trim).filter(|name| !name.is_empty()).map(String::from).collect())
    }
    #[cfg(not(windows))]
    Ok(Vec::new())
}

fn check_label(printer: &str, tape: u32, bytes: &[u8]) -> Result<(), String> {
    if printer.trim().is_empty() || printer.len() > 200 || printer.chars().any(char::is_control) {
        return Err("Wähle einen Drucker.".into());
    }
    if ![6, 9, 12, 18, 24].contains(&tape) {
        return Err("Diese Bandbreite gibt es nicht.".into());
    }
    if !bytes.starts_with(&PNG_SIGNATURE) || bytes.len() > 10 * 1024 * 1024 {
        return Err("Das erzeugte Etikett ist kein gültiges PNG.".into());
    }
    Ok(())
}

/// Prints a label image on a tape printer. `tape` is the tape width in mm.
#[tauri::command]
async fn print_label(printer: String, tape: u32, bytes: Vec<u8>) -> Result<(), String> {
    check_label(&printer, tape, &bytes)?;
    #[cfg(windows)]
    {
        let folder = tempfile::tempdir().map_err(describe)?;
        let image = folder.path().join("etikett.png");
        fs::write(&image, &bytes).map_err(describe)?;
        run_print_script(Some((&image, &printer, tape))).map(|_| ())
    }
    #[cfg(not(windows))]
    Err("Direktes Drucken gibt es nur unter Windows. Speichere das Etikett als PNG.".into())
}

#[tauri::command]
fn load_devices(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    read_devices(&devices_file(&app)?)
}

#[tauri::command]
fn save_devices(
    app: tauri::AppHandle,
    devices: serde_json::Value,
    original: Option<serde_json::Value>,
) -> Result<(), String> {
    write_devices(&devices_file(&app)?, devices, original)
}

fn profile_fqbn(id: &str) -> Result<String, String> {
    let profiles: Vec<BoardProfile> = serde_json::from_str(include_str!("../../src/boards.json"))
        .map_err(|error| error.to_string())?;
    profiles
        .into_iter()
        .find(|profile| profile.id == id)
        .map(|profile| profile.fqbn)
        .or_else(|| extensions::board_fqbn(id))
        .ok_or_else(|| "Unbekanntes Boardprofil.".into())
}

fn read_settings(folder: &Path) -> Result<ProjectSettings, String> {
    match fs::read(folder.join("core-studio.json")) {
        Ok(bytes) => {
            let settings: ProjectSettings = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Ungültige Projekteinstellungen: {error}"))?;
            if settings.version != 1 {
                return Err(
                    "Diese Projekteinstellungen brauchen eine andere OpenMCI-Version.".into(),
                );
            }
            // A board of a removed extension must not lock the project.
            if !settings.board.is_empty() && !settings.board.starts_with(extensions::BOARD_PREFIX) {
                profile_fqbn(&settings.board)?;
            }
            Ok(settings)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(ProjectSettings::default()),
        Err(error) => Err(describe(error)),
    }
}

#[tauri::command]
fn project_settings(path: PathBuf) -> Result<ProjectSettings, String> {
    read_settings(&editable_project(&path)?.0)
}

#[tauri::command]
fn save_project_settings(
    path: PathBuf,
    mut settings: ProjectSettings,
    original: ProjectSettings,
) -> Result<(), String> {
    let (folder, _) = editable_project(&path)?;
    let folder = folder.as_path();
    if !settings.board.is_empty() {
        profile_fqbn(&settings.board)?;
    }
    if !settings.idf_chip.is_empty() {
        idf::check_chip(&settings.idf_chip)?;
    }
    profile::check(&settings)?;
    if settings.version != 1 {
        return Err("Diese Projekteinstellungen brauchen eine andere OpenMCI-Version.".into());
    }
    let mut names = std::collections::HashSet::new();
    for layout in &settings.layouts {
        if layout.name.trim().is_empty()
            || layout.name.chars().count() > 60
            || !names.insert(layout.name.trim().to_lowercase())
        {
            return Err(
                "Jedes Layout braucht einen eigenen Namen mit höchstens 60 Zeichen.".into(),
            );
        }
        profile_fqbn(&layout.board)?;
    }
    if !settings.active_layout.is_empty()
        && !settings
            .layouts
            .iter()
            .any(|layout| layout.name == settings.active_layout && layout.board == settings.board)
    {
        return Err("Das aktive Layout passt nicht zum Projektboard.".into());
    }
    if read_settings(folder)? != original {
        return Err("Die Projekteinstellungen wurden ausserhalb von OpenMCI geändert.".into());
    }
    // This editor only owns the fields defined by the current settings schema.
    settings.extensions = original.extensions;
    let mut contents = serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?;
    contents.push(b'\n');
    write_atomic(&folder.join("core-studio.json"), folder, &contents)
}

fn sketch_path(path: &Path) -> Result<&Path, String> {
    let folder = path.parent().ok_or("Der Sketch braucht einen Ordner.")?;
    if !path.is_absolute()
        || path.extension().and_then(|extension| extension.to_str()) != Some("ino")
        || path.file_stem() != folder.file_name()
    {
        return Err("Datei und Ordner müssen gleich heissen, z. B. Blink/Blink.ino.".into());
    }
    Ok(folder)
}

/// Main sketch an Arduino source belongs to: itself, or the `.ino` named like the folder it
/// lies in, up to three levels above (`Blink/src/util/calc.cpp` belongs to `Blink/Blink.ino`).
fn main_sketch(path: &Path) -> Option<PathBuf> {
    if sketch_path(path).is_ok() {
        return Some(path.to_path_buf());
    }
    path.parent()?.ancestors().take(4).find_map(|folder| {
        let main = folder.join(folder.file_name()?).with_extension("ino");
        // `with_extension` would cut a name with a dot, so the rule is checked once more.
        (sketch_path(&main).is_ok() && main.is_file()).then_some(main)
    })
}

/// Folder and framework of a file the editor may open: an Arduino sketch (`Blink/Blink.ino`),
/// another source in its folder, or a C/C++ source inside an ESP-IDF project (`blink/main/main.c`).
fn editable_project(path: &Path) -> Result<(PathBuf, Framework), String> {
    if let Ok(folder) = sketch_path(path) {
        return Ok((folder.to_path_buf(), Framework::Arduino));
    }
    let extension = path.extension().and_then(|extension| extension.to_str());
    let source = matches!(extension, Some("c" | "cpp" | "h" | "hpp"));
    let plain = !path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir));
    if path.is_absolute() && plain && (source || extension == Some("ino")) {
        if let Some(main) = main_sketch(path) {
            return Ok((sketch_path(&main)?.to_path_buf(), Framework::Arduino));
        }
    }
    if path.is_absolute() && source && plain {
        if let Some(root) = idf::project_root(path) {
            return Ok((root, Framework::EspIdf));
        }
    }
    Err("Öffne einen Arduino-Sketch (Blink/Blink.ino) oder eine C-Datei in einem ESP-IDF-Projekt (mit CMakeLists.txt und Ordner main).".into())
}

fn describe(error: io::Error) -> String {
    error.to_string()
}

#[tauri::command]
fn create_sketch(location: PathBuf) -> Result<Sketch, String> {
    let name = location
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Ungültiger Projektname.")?;
    let name = name.strip_suffix(".ino").unwrap_or(name);
    if !location.is_absolute()
        || name.is_empty()
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("Verwende Buchstaben, Zahlen und Unterstriche im Projektnamen.".into());
    }
    let folder = location.with_file_name(name);
    let path = folder.join(format!("{name}.ino"));
    let parent = folder.parent().ok_or("Ungültiger Projektordner.")?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    fs::write(staging.path().join(format!("{name}.ino")), EMPTY_SKETCH).map_err(describe)?;
    // Windows rename refuses an existing target directory.
    fs::rename(staging.path(), &folder).map_err(describe)?;
    open_sketch(path)
}

#[tauri::command]
fn open_sketch(path: PathBuf) -> Result<Sketch, String> {
    let (folder, framework) = editable_project(&path)?;
    let source = fs::read_to_string(&path).map_err(describe)?;
    let main = match framework {
        Framework::Arduino => main_sketch(&path).unwrap_or_else(|| path.clone()),
        Framework::EspIdf => folder,
    };
    Ok(Sketch {
        path: path.to_string_lossy().into_owned(),
        main: main.to_string_lossy().into_owned(),
        source,
        framework,
    })
}

/// Creates `<location>/` as a minimal ESP-IDF project for the ESP32-S3 and opens `main/main.c`.
#[tauri::command]
fn create_idf_project(location: PathBuf) -> Result<Sketch, String> {
    let name = location
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Ungültiger Projektname.")?;
    if !location.is_absolute()
        || name.is_empty()
        || !name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("Verwende Buchstaben, Zahlen und Unterstriche im Projektnamen.".into());
    }
    let parent = location.parent().ok_or("Ungültiger Projektordner.")?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    let main = idf::write_template(staging.path(), name).map_err(describe)?;
    let settings = ProjectSettings {
        framework: Framework::EspIdf,
        idf_chip: "esp32s3".into(),
        ..Default::default()
    };
    let mut contents = serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?;
    contents.push(b'\n');
    fs::write(staging.path().join("core-studio.json"), contents).map_err(describe)?;
    let relative = main.strip_prefix(staging.path()).map_err(|error| error.to_string())?.to_path_buf();
    // Windows rename refuses an existing target directory.
    fs::rename(staging.path(), &location).map_err(describe)?;
    open_sketch(location.join(relative))
}

fn idf_settings(path: &Path) -> Result<(PathBuf, String), String> {
    let (root, framework) = editable_project(path)?;
    if framework != Framework::EspIdf {
        return Err("Diese Datei gehört nicht zu einem ESP-IDF-Projekt.".into());
    }
    let chip = read_settings(&root)?.idf_chip;
    if chip.is_empty() {
        return Err("Wähle zuerst den ESP-IDF-Chip des Projekts.".into());
    }
    Ok((root, chip))
}

#[tauri::command]
async fn compile_idf(app: tauri::AppHandle, path: PathBuf) -> Result<BuildResult, String> {
    let archive = firmware::archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (root, chip) = idf_settings(&path)?;
        firmware::build_and_archive_idf(&archive, &root, &chip).map(|(result, _)| result)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn upload_idf(
    app: tauri::AppHandle,
    path: PathBuf,
    port: SerialPort,
    live: tauri::State<'_, std::sync::Arc<live::Sessions>>,
) -> Result<BuildResult, String> {
    let archive = firmware::archive_root(&app)?;
    let live = live.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        live.exclusive(|| {
            let (root, chip) = idf_settings(&path)?;
            if !serial_ports()?.contains(&port) {
                return Err("Der ausgewählte Port ist nicht mehr verfügbar. Suche die Ports erneut.".into());
            }
            let (result, build) = firmware::build_and_archive_idf(&archive, &root, &chip)?;
            flash_build(result, build, &port, &archive, false)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
struct IdfInstallInfo {
    path: String,
    version: String,
}

#[tauri::command]
async fn idf_installations() -> Result<Vec<IdfInstallInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        idf::idf_installs()
            .into_iter()
            .map(|install| IdfInstallInfo {
                path: install.path.to_string_lossy().into_owned(),
                version: install.version.to_string(),
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn save_sketch(path: PathBuf, source: String, original: String) -> Result<(), String> {
    editable_project(&path)?;
    let folder = path.parent().ok_or("Ungültiger Ordner.")?;
    if fs::read_to_string(&path).map_err(describe)? != original {
        return Err("Die Datei wurde ausserhalb von OpenMCI geändert. Sichere deinen Text und öffne die Datei erneut.".into());
    }
    write_atomic(&path, folder, source.as_bytes())
}

fn write_atomic(path: &Path, folder: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut temporary = tempfile::NamedTempFile::new_in(folder).map_err(describe)?;
    temporary.write_all(bytes).map_err(describe)?;
    temporary.as_file().sync_all().map_err(describe)?;
    temporary
        .persist(path)
        .map_err(|error| describe(error.error))?;
    Ok(())
}

fn hidden_command(program: std::ffi::OsString) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

fn parse_base_mac(output: &str) -> Option<String> {
    output.lines().find_map(|line| {
        let value = line.trim().strip_prefix("MAC:")?.trim();
        let octets: Vec<_> = value.split(':').collect();
        (octets.len() == 6
            && octets
                .iter()
                .all(|part| part.len() == 2 && part.bytes().all(|byte| byte.is_ascii_hexdigit())))
        .then(|| value.to_ascii_uppercase())
    })
}

#[derive(Serialize)]
struct EspIdentity {
    mac: String,
    chip: Option<String>,
}

fn validate_probe_port(
    ports: &[SerialPort],
    port: &SerialPort,
    baseline: Option<&[String]>,
) -> Result<(), String> {
    if !ports.contains(port) {
        return Err("Der USB-Port hat sich geändert. Suche den Port erneut.".into());
    }
    if let Some(baseline) = baseline {
        let mut added = ports
            .iter()
            .filter(|entry| !baseline.contains(&entry.address));
        if added.next() != Some(port) || added.next().is_some() {
            return Err("Der neue USB-Port ist nicht mehr eindeutig. Wähle ihn von Hand.".into());
        }
    }
    Ok(())
}

fn read_base_mac(port: SerialPort, baseline: Option<Vec<String>>) -> Result<EspIdentity, String> {
    let tool = std::env::var_os("OPENMCI_ESPTOOL")
        .ok_or("esptool fehlt. Starte OpenMCI mit dem lokalen Starter oder trage die Adresse von Hand ein.")?;
    validate_probe_port(&serial_ports()?, &port, baseline.as_deref())?;
    let output = hidden_command(tool)
        .args([
            "--port",
            &port.address,
            "--before",
            "default-reset",
            "--after",
            "hard-reset",
            "--no-stub",
            "read-mac",
        ])
        .output()
        .map_err(describe)?;
    let log = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() {
        return Err(format!(
            "MAC konnte nicht gelesen werden. {} {}",
            log,
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    let mac = parse_base_mac(&log).ok_or("esptool hat keine lesbare Basis-MAC gemeldet.")?;
    let chip = log.lines().find_map(|line| {
        line.trim()
            .strip_prefix("Chip type:")
            .or_else(|| line.trim().strip_prefix("Chip is "))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    });
    Ok(EspIdentity { mac, chip })
}

fn copy_project_files(source: &Path, destination: &Path) -> io::Result<()> {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = destination.join(entry.file_name());
        if kind.is_dir() {
            fs::create_dir(&target)?;
            copy_project_files(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        } else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Der Ordner enthält eine Verknüpfung.",
            ));
        }
    }
    Ok(())
}

#[tauri::command]
async fn import_sketch_library(path: PathBuf, source: PathBuf) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = sketch_path(&path)?;
        let source = source.canonicalize().map_err(describe)?;
        if !path.is_file() || !source.join("library.properties").is_file() {
            return Err("Öffne einen Sketch und wähle einen Arduino-Bibliotheksordner mit library.properties.".into());
        }
        let name = source.file_name().and_then(|name| name.to_str()).ok_or("Ungültiger Bibliotheksname.")?;
        let libraries = folder.join("libraries");
        fs::create_dir_all(&libraries).map_err(describe)?;
        let libraries = libraries.canonicalize().map_err(describe)?;
        if libraries.starts_with(&source) {
            return Err("Wähle einen Bibliotheksordner ausserhalb des Projekts.".into());
        }
        let destination = libraries.join(name);
        if destination.exists() {
            return Err(format!("Die Bibliothek «{name}» ist bereits im Sketch vorhanden."));
        }
        let staging = tempfile::tempdir_in(&libraries).map_err(describe)?;
        let staged = staging.path().join(name);
        fs::create_dir(&staged).map_err(describe)?;
        copy_project_files(&source, &staged).map_err(describe)?;
        fs::rename(staged, destination).map_err(describe)?;
        Ok(name.to_owned())
    }).await.map_err(|error| error.to_string())?
}

fn upload(
    path: PathBuf,
    port: SerialPort,
    board: &str,
    archive: &Path,
    require_identity: bool,
) -> Result<BuildResult, String> {
    if !serial_ports()?.contains(&port) {
        return Err(
            "Der ausgewählte Port ist nicht mehr verfügbar. Suche die Ports erneut.".into(),
        );
    }
    let (result, build) = firmware::build_and_archive(archive, path, board)?;
    flash_build(result, build, &port, archive, require_identity)
}

/// Flashes a finished build, if there is one, and notes it as the last upload of the device.
fn flash_build(
    mut result: BuildResult,
    build: Option<firmware::ArchivedBuild>,
    port: &SerialPort,
    archive: &Path,
    require_identity: bool,
) -> Result<BuildResult, String> {
    let Some(build) = build else {
        return Ok(result);
    };
    build.verify()?;
    let identity =
        firmware::matching_port(port, serial_ports()?).filter(|current| current == port);
    if require_identity && identity.is_none() {
        return Err("Das ursprüngliche USB-Gerät ist nicht mehr eindeutig erreichbar.".into());
    }
    let flashed = build.flash(port)?;
    result.success = flashed.success;
    result.stdout.push_str(&flashed.stdout);
    result.stderr.push_str(&flashed.stderr);
    if result.success {
        if let Some(identity) = identity {
            if let Err(error) = firmware::record_upload(archive, &identity, &build) {
                result.stderr.push_str(&format!("\nUSB-Upload erfolgreich, Wiederherstellungseintrag konnte nicht gespeichert werden: {error}\n"));
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_arduino_sketches_and_sources_inside_idf_projects() {
        let temp = tempfile::tempdir().unwrap();
        let blink = temp.path().join("Blink");
        fs::create_dir(&blink).unwrap();
        assert_eq!(editable_project(&blink.join("Blink.ino")).unwrap(), (blink.clone(), Framework::Arduino));

        let sketch = create_idf_project(temp.path().join("hallo_idf")).unwrap();
        let root = temp.path().join("hallo_idf");
        assert_eq!(sketch.framework, Framework::EspIdf);
        assert_eq!(PathBuf::from(&sketch.path), root.join("main").join("main.c"));
        assert!(sketch.source.contains("app_main"));
        assert!(fs::read_to_string(root.join("CMakeLists.txt")).unwrap().contains("project(hallo_idf)"));
        let settings = project_settings(PathBuf::from(&sketch.path)).unwrap();
        assert_eq!((settings.framework, settings.idf_chip.as_str()), (Framework::EspIdf, "esp32s3"));
        assert_eq!(idf_settings(Path::new(&sketch.path)).unwrap(), (root.clone(), "esp32s3".into()));

        save_sketch(PathBuf::from(&sketch.path), "void app_main(void) {}\n".into(), sketch.source.clone()).unwrap();
        assert_eq!(open_sketch(PathBuf::from(&sketch.path)).unwrap().source, "void app_main(void) {}\n");

        assert!(editable_project(&root.join("main").join("..").join("main").join("main.c")).is_err());
        assert!(editable_project(&root.join("notes.txt")).is_err());
        assert!(editable_project(&temp.path().join("lose.c")).is_err());
        assert!(create_idf_project(temp.path().join("hallo_idf")).is_err());
        assert!(create_idf_project(temp.path().join("mit leerzeichen")).is_err());

        let mut changed = settings.clone();
        changed.idf_chip = "esp99".into();
        assert!(save_project_settings(PathBuf::from(&sketch.path), changed, settings.clone()).is_err());
        let mut changed = settings.clone();
        changed.idf_chip = "esp32c3".into();
        save_project_settings(PathBuf::from(&sketch.path), changed, settings).unwrap();
        assert_eq!(project_settings(PathBuf::from(&sketch.path)).unwrap().idf_chip, "esp32c3");
    }

    #[test]
    fn framework_is_only_written_for_esp_idf_targets() {
        let old = r#"{"version":1,"board":"","pins":{}}"#;
        let settings: ProjectSettings = serde_json::from_str(old).unwrap();
        assert_eq!(settings.framework, Framework::Arduino);
        let saved = serde_json::to_value(&settings).unwrap();
        assert!(saved.get("framework").is_none() && saved.get("idfVersion").is_none());

        let idf: ProjectSettings = serde_json::from_str(
            r#"{"version":1,"board":"","pins":{},"framework":"esp-idf","idfVersion":"5.3"}"#,
        )
        .unwrap();
        assert_eq!(idf.framework, Framework::EspIdf);
        let saved = serde_json::to_value(&idf).unwrap();
        assert_eq!(saved["framework"], "esp-idf");
        assert_eq!(saved["idfVersion"], "5.3");
        assert!(serde_json::from_str::<ProjectSettings>(
            r#"{"version":1,"board":"","pins":{},"framework":"zephyr"}"#
        )
        .is_err());
    }
    use crate::arduino::{compile, parse_ports};

    #[test]
    fn project_round_trip_protects_existing_work() {
        let root = tempfile::tempdir().unwrap();
        let location = root.path().join("MeineIdee.ino");
        let sketch = create_sketch(location.clone()).unwrap();
        let path = PathBuf::from(&sketch.path);
        assert_eq!(sketch.source, EMPTY_SKETCH);

        let edited = "// Lokale Änderung\n";
        save_sketch(path.clone(), edited.into(), sketch.source.clone()).unwrap();
        assert!(create_sketch(location).is_err());
        assert!(save_sketch(path.clone(), "Alt".into(), sketch.source).is_err());
        assert_eq!(open_sketch(path).unwrap().source, edited);
    }

    #[test]
    fn device_inventory_file_round_trips_and_rejects_conflicts() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sub").join("devices.json");
        assert_eq!(read_devices(&file).unwrap(), None);
        let first = serde_json::json!([{"uid":"a","id":"TX-01","name":"ESP-Now TX"}]);
        write_devices(&file, first.clone(), None).unwrap();
        assert_eq!(read_devices(&file).unwrap(), Some(first.clone()));
        // A stale original from another window must not overwrite newer data.
        assert!(write_devices(&file, serde_json::json!([]), None).is_err());
        assert!(write_devices(&file, serde_json::json!({"uid":"x"}), Some(first.clone())).is_err());
        write_devices(&file, serde_json::json!([]), Some(first)).unwrap();
        assert_eq!(read_devices(&file).unwrap(), Some(serde_json::json!([])));
    }

    #[test]
    fn label_print_needs_a_printer_a_known_tape_and_a_png() {
        let mut image = PNG_SIGNATURE.to_vec();
        image.extend_from_slice(b"daten");
        assert!(check_label("Brother PT-P700", 12, &image).is_ok());
        assert!(check_label(" ", 12, &image).is_err());
        assert!(check_label("Drucker\nzwei", 12, &image).is_err());
        assert!(check_label("Brother PT-P700", 13, &image).is_err());
        assert!(check_label("Brother PT-P700", 12, b"kein png").is_err());
    }

    #[test]
    fn label_png_is_written_only_as_png() {
        let root = tempfile::tempdir().unwrap();
        let mut image = PNG_SIGNATURE.to_vec();
        image.extend_from_slice(b"rest");
        let target = root.path().join("Etikett.png");
        save_png(target.clone(), image.clone()).unwrap();
        assert_eq!(fs::read(&target).unwrap(), image);
        assert!(save_png(root.path().join("Etikett.exe"), image.clone()).is_err());
        assert!(save_png(PathBuf::from("Etikett.png"), image).is_err());
        assert!(save_png(root.path().join("leer.png"), b"not a png".to_vec()).is_err());
    }

    #[test]
    fn assigned_device_is_optional_and_round_trips() {
        let root = tempfile::tempdir().unwrap();
        let sketch = create_sketch(root.path().join("Sender.ino")).unwrap();
        let path = PathBuf::from(sketch.path);
        let original = project_settings(path.clone()).unwrap();
        assert!(original.device.is_empty());
        let edited = ProjectSettings {
            device: "uid-123".into(),
            ..original.clone()
        };
        save_project_settings(path.clone(), edited, original).unwrap();
        assert_eq!(project_settings(path.clone()).unwrap().device, "uid-123");
        let text = fs::read_to_string(path.with_file_name("core-studio.json")).unwrap();
        assert!(text.contains("\"device\": \"uid-123\""));
    }

    #[test]
    fn saving_settings_preserves_unknown_metadata_and_rejects_conflicts() {
        let root = tempfile::tempdir().unwrap();
        let sketch = create_sketch(root.path().join("Sensor.ino")).unwrap();
        let path = PathBuf::from(sketch.path);
        let metadata = path.with_file_name("core-studio.json");
        fs::write(
            &metadata,
            r#"{"version":1,"board":"","pins":{},"future":{"targets":["sensor"]}}"#,
        )
        .unwrap();

        let original = project_settings(path.clone()).unwrap();
        let edited = ProjectSettings {
            board: "uno".into(),
            ..ProjectSettings::default()
        };
        save_project_settings(path.clone(), edited, original).unwrap();
        let saved = project_settings(path.clone()).unwrap();
        assert_eq!(saved.board, "uno");
        assert_eq!(
            saved.extensions["future"],
            serde_json::json!({"targets":["sensor"]})
        );

        fs::write(
            &metadata,
            r#"{"version":1,"board":"uno","pins":{},"future":{"targets":["gateway"]}}"#,
        )
        .unwrap();
        assert!(save_project_settings(path.clone(), saved.clone(), saved).is_err());
        assert_eq!(
            project_settings(path).unwrap().extensions["future"],
            serde_json::json!({"targets":["gateway"]}),
        );
    }

    #[test]
    fn board_and_pin_settings_are_portable_and_protect_external_changes() {
        let root = tempfile::tempdir().unwrap();
        let sketch = create_sketch(root.path().join("Blink.ino")).unwrap();
        let path = PathBuf::from(sketch.path);
        let original = project_settings(path.clone()).unwrap();
        assert!(original.layouts.is_empty());
        let mut settings = original.clone();
        settings.board = "waveshare-n8r8".into();
        settings.pins.insert(
            4,
            PinAssignment {
                mode: PinMode::Input,
                name: "Taster".into(),
            },
        );
        settings.layouts = vec![
            NamedLayout {
                name: "Tastertest".into(),
                board: settings.board.clone(),
                pins: settings.pins.clone(),
            },
            NamedLayout {
                name: "XIAO-Test".into(),
                board: "xiao-esp32s3".into(),
                pins: Default::default(),
            },
        ];
        settings.active_layout = "Tastertest".into();
        save_project_settings(path.clone(), settings.clone(), original.clone()).unwrap();
        assert!(project_settings(path.clone()).unwrap() == settings);
        assert!(save_project_settings(path, original.clone(), original).is_err());
        assert!(profile_fqbn("--upload").is_err());
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den ESP32-Core"]
    fn real_compiler_reports_success_and_syntax_error() {
        let root = tempfile::tempdir().unwrap();
        let sketch = create_sketch(root.path().join("Blink.ino")).unwrap();
        let path = PathBuf::from(&sketch.path);
        let generic = profile_fqbn("esp32s3").unwrap();
        let waveshare = profile_fqbn("waveshare-n8r8").unwrap();
        let result = compile(path.clone(), &generic, None).unwrap();
        assert!(result.success, "{}", result.stderr);

        let with_led = include_str!("../../examples/Blink/Blink.ino").replace("// #define", "#define");
        save_sketch(path.clone(), with_led.clone(), sketch.source).unwrap();
        let firmware = tempfile::tempdir().unwrap();
        let result = compile(path.clone(), &waveshare, Some(firmware.path())).unwrap();
        assert!(result.success, "{}", result.stderr);
        assert!(firmware.path().join("Blink.ino.bin").is_file());
        assert!(firmware.path().join("Blink.ino.bootloader.bin").is_file());
        assert!(firmware.path().join("Blink.ino.partitions.bin").is_file());

        save_sketch(path.clone(), format!("{with_led}\nKaputterCpp\n"), with_led).unwrap();
        let result = compile(path, &generic, None).unwrap();
        assert!(!result.success);
        assert!(
            result
                .stderr
                .lines()
                .any(|line| line.contains("Blink.ino:") && line.contains("error:")),
            "{}",
            result.stderr
        );
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den ESP32-Core"]
    fn live_discovery_rejects_a_missing_port_before_upload() {
        assert!(installed_core_version("esp32:esp32").unwrap().is_some());
        let port = SerialPort {
            address: "OpenMCI-NoSuchPort".into(),
            protocol: "serial".into(),
            label: String::new(),
            hardware_id: String::new(),
            protocol_label: String::new(),
            properties: Default::default(),
        };
        let profile = profile_fqbn("esp32s3").unwrap();
        let result = upload(PathBuf::new(), port, &profile, Path::new(""), false);
        assert!(
            matches!(result, Err(message) if message.contains("Port ist nicht mehr verfügbar"))
        );
    }

    #[test]
    fn discovery_keeps_serial_ports_and_handles_empty_results() {
        assert!(parse_ports(r#"{"detected_ports":null}"#)
            .unwrap()
            .is_empty());
        let ports = parse_ports(r#"{"detected_ports":[
          {"port":{"protocol":"network","address":"192.0.2.1"}},
          {"port":{"protocol":"serial","address":"COM7","label":"USB","properties":{"serialNumber":"test"}}}
        ]}"#).unwrap();
        assert_eq!(ports.len(), 1);
        assert_eq!(ports[0].address, "COM7");
    }

    #[test]
    fn missing_usb_serial_numbers_are_filled_in_and_existing_ones_kept() {
        let mut ports = parse_ports(
            r#"{"detected_ports":[
            {"port":{"address":"COM20","protocol":"serial","properties":{"vid":"0x303A","pid":"0x1001","serialNumber":""}}},
            {"port":{"address":"COM21","protocol":"serial","properties":{"vid":"0x303A","pid":"0x1001"}}},
            {"port":{"address":"COM22","protocol":"serial","properties":{"serialNumber":"KEEP"}}},
            {"port":{"address":"COM1","protocol":"serial"}}]}"#,
        )
        .unwrap();
        let serials = [
            ("COM20".to_string(), "1C:DB:D4:00:00:01".to_string()),
            ("COM21".to_string(), " 98:3D:AE:00:00:03 ".to_string()),
            ("COM22".to_string(), "OTHER".to_string()),
        ];
        crate::arduino::fill_usb_serials(&mut ports, &serials);
        let serial = |index: usize| ports[index].properties.get("serialNumber").cloned();
        assert_eq!(serial(0).as_deref(), Some("1C:DB:D4:00:00:01"));
        assert_eq!(serial(1).as_deref(), Some("98:3D:AE:00:00:03"));
        assert_eq!(serial(2).as_deref(), Some("KEEP"));
        assert_eq!(serial(3), None);
    }

    #[test]
    #[ignore = "Zeigt die echten Ports dieses PCs"]
    fn real_ports_are_listed() {
        for port in crate::arduino::serial_ports().unwrap() {
            println!("{} {:?}", port.address, port.properties);
        }
    }

    #[test]
    fn base_mac_is_extracted_as_six_hex_octets() {
        assert_eq!(
            parse_base_mac("Chip type: ESP32-S3\nMAC:                 02:aa:bb:cc:dd:ee"),
            Some("02:AA:BB:CC:DD:EE".to_string())
        );
        assert_eq!(parse_base_mac("MAC: invalid"), None);
    }

    #[test]
    fn automatic_probe_requires_exactly_one_new_port() {
        let ports = parse_ports(
            r#"{"detected_ports":[
            {"port":{"protocol":"serial","address":"COM1"}},
            {"port":{"protocol":"serial","address":"COM2"}}
        ]}"#,
        )
        .unwrap();
        assert!(validate_probe_port(&ports, &ports[1], Some(&["COM1".into()])).is_ok());
        assert!(validate_probe_port(&ports, &ports[1], Some(&[])).is_err());
        assert!(validate_probe_port(&ports[..1], &ports[1], Some(&["COM1".into()])).is_err());
        assert!(validate_probe_port(&ports, &ports[1], None).is_ok());
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den AVR-Core"]
    fn real_arduino_uno_build() {
        assert!(installed_core_version("arduino:avr").unwrap().is_some());
        let root = tempfile::tempdir().unwrap();
        let sketch = create_sketch(root.path().join("Blink.ino")).unwrap();
        let uno = profile_fqbn("uno").unwrap();
        let result = compile(PathBuf::from(sketch.path), &uno, None).unwrap();
        assert!(result.success, "{}", result.stderr);
    }
}

#[tauri::command]
async fn compile_sketch(
    app: tauri::AppHandle,
    path: PathBuf,
    board: String,
) -> Result<BuildResult, String> {
    let fqbn = profile_fqbn(&board)?;
    let archive = firmware::archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        firmware::build_and_archive(&archive, path, &fqbn).map(|(result, _)| result)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_ports() -> Result<Vec<SerialPort>, String> {
    tauri::async_runtime::spawn_blocking(serial_ports)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn usb_port_snapshot() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut snapshot: Vec<_> = serialport::available_ports()
            .map_err(|error| error.to_string())?
            .into_iter()
            .filter_map(|port| match port.port_type {
                serialport::SerialPortType::UsbPort(usb) => Some(format!(
                    "{}:{:04x}:{:04x}:{}",
                    port.port_name,
                    usb.vid,
                    usb.pid,
                    usb.serial_number.unwrap_or_default()
                )),
                _ => None,
            })
            .collect();
        snapshot.sort_unstable();
        snapshot.dedup();
        Ok(snapshot)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn board_core_version(board: String) -> Result<Option<String>, String> {
    let fqbn = profile_fqbn(&board)?;
    let core = fqbn.split(':').take(2).collect::<Vec<_>>().join(":");
    tauri::async_runtime::spawn_blocking(move || installed_core_version(&core))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn arduino_tool_versions(board: String) -> Result<arduino::ToolVersions, String> {
    let fqbn = profile_fqbn(&board)?;
    tauri::async_runtime::spawn_blocking(move || arduino::installed_versions(&fqbn))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn probe_base_mac(
    port: SerialPort,
    board: String,
    baseline: Option<Vec<String>>,
    live: tauri::State<'_, std::sync::Arc<live::Sessions>>,
) -> Result<EspIdentity, String> {
    if !profile_fqbn(&board)?.starts_with("esp32:esp32:") {
        return Err("Das Auslesen der Basis-MAC ist nur für ESP32-Boards verfügbar.".into());
    }
    let live = live.inner().clone();
    tauri::async_runtime::spawn_blocking(move || live.exclusive(|| read_base_mac(port, baseline)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn upload_sketch(
    app: tauri::AppHandle,
    path: PathBuf,
    port: SerialPort,
    board: String,
    original_port: Option<SerialPort>,
    live: tauri::State<'_, std::sync::Arc<live::Sessions>>,
) -> Result<BuildResult, String> {
    let fqbn = profile_fqbn(&board)?;
    let archive = firmware::archive_root(&app)?;
    let live = live.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        live.exclusive(|| {
            let require_identity = original_port.is_some();
            let port = match original_port {
                Some(original) => firmware::matching_port(&original, serial_ports()?)
                    .ok_or("Das ursprüngliche USB-Gerät ist nicht eindeutig erreichbar.")?,
                None => port,
            };
            upload(path, port, &fqbn, &archive, require_identity)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The page may open one window of its own for the lower panel and nothing else. It starts empty
/// and is filled by the main window, so it runs the same code with the same rights.
fn panel_window(app: &tauri::AppHandle, url: tauri::Url, features: tauri::webview::NewWindowFeatures) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    use tauri::webview::NewWindowResponse;
    if url.as_str() != "about:blank" || app.get_webview_window(PANEL_WINDOW).is_some() {
        return NewWindowResponse::Deny;
    }
    let window = tauri::WebviewWindowBuilder::new(app, PANEL_WINDOW, tauri::WebviewUrl::External(url))
        .window_features(features)
        .title("OpenMCI")
        .build();
    match window {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

const PANEL_WINDOW: &str = "panel";

/// Pages of the project on the internet, see `AboutDialog.tsx`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum ProjectPage {
    License,
    Source,
}

/// Opens a page of the project in the browser. The addresses are fixed here, so the window cannot
/// open anything else.
#[tauri::command]
fn open_project_page(page: ProjectPage) -> Result<(), String> {
    let address = match page {
        ProjectPage::License => "https://github.com/fabuschmidcode/OpenMCI/blob/main/LICENSE",
        ProjectPage::Source => "https://github.com/fabuschmidcode/OpenMCI",
    };
    std::process::Command::new("explorer").arg(address).spawn().map(|_| ()).map_err(describe)
}

#[tauri::command]
fn close_panel_window(app: tauri::AppHandle) -> Result<(), String> {
    app.get_webview_window(PANEL_WINDOW)
        .map_or(Ok(()), |window| window.destroy().map_err(|error| error.to_string()))
}

fn main() {
    // Claude Code starts the program like this, see claude.rs.
    if std::env::args().nth(1).as_deref() == Some("--mcp") {
        return claude::serve();
    }
    let context = tauri::generate_context!();
    toolchain::configure_startup(&context);
    // `OpenMCI.exe "<folder or sketch>"` opens that path, see start.rs.
    let cwd = std::env::current_dir().unwrap_or_default();
    let start_path = std::sync::Arc::new(start::StartPath::new(start::requested(std::env::args_os(), &cwd)));
    let mut builder = tauri::Builder::default();
    // A second start brings the running window to the front instead of opening the same
    // projects twice, and hands its path over. Development builds stay free to run next to
    // an installed app.
    if !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(path) = start::requested(args, Path::new(&cwd)) {
                app.state::<std::sync::Arc<start::StartPath>>().set(path);
                let _ = tauri::Emitter::emit(app, "start-path", ());
            }
            if let Some(window) = app.get_webview_window("main") {
                drop(window.unminimize());
                drop(window.show());
                drop(window.set_focus());
            }
        }));
    }
    builder
        .manage(std::sync::Arc::new(live::Sessions::default()))
        .manage(std::sync::Arc::new(simulator::Simulator::default()))
        .manage(std::sync::Arc::new(codehelp::CodeHelp::default()))
        .manage(std::sync::Arc::new(claude::Claude::default()))
        .manage(start_path)
        .setup(|app| {
            let config = app.config().app.windows.first().cloned().ok_or("Das Fenster fehlt in der Konfiguration.")?;
            let handle = app.handle().clone();
            tauri::WebviewWindowBuilder::from_config(app, &config)?
                .title(format!("OpenMCI {}", app.package_info().version))
                .on_new_window(move |url, features| panel_window(&handle, url, features))
                .build()?;
            let _ = extensions::refresh(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            create_sketch,
            create_idf_project,
            compile_idf,
            upload_idf,
            idf_installations,
            open_sketch,
            start::take_start_path,
            save_sketch,
            files::list_sketch_files,
            files::create_sketch_file,
            files::rename_task_block,
            files::delete_task_block,
            files::search_sketch,
            files::write_generated_file,
            files::save_text,
            files::update_project_doc,
            firmware::build_details,
            extensions::load_extensions,
            extensions::save_extension,
            extensions::import_extension,
            extensions::remove_extension,
            extensions::read_picture,
            firmware::debug_archived_build,
            files::open_terminal,
            git::git_overview,
            git::git_init,
            git::git_diff,
            git::git_commit,
            git::git_branch,
            git::git_sync,
            profile::store_library_version,
            profile::missing_library_versions,
            profile::board_options,
            firmware::list_builds,
            firmware::flash_archived_build,
            firmware::reveal_build,
            compile_sketch,
            import_sketch_library,
            libraries::search_libraries,
            libraries::update_library_catalogue,
            libraries::install_catalogue_library,
            libraries::resolve_sketch_includes,
            load_devices,
            save_devices,
            save_png,
            list_printers,
            print_label,
            programs::library_folder,
            programs::reveal_library,
            programs::project_history,
            programs::version_source,
            programs::restore_group_version,
            programs::list_project_groups,
            programs::list_project_folders,
            programs::create_project_folder,
            programs::remove_project_folder,
            programs::move_library_item,
            programs::rename_library_item,
            programs::copy_library_item,
            programs::set_project_icon,
            programs::set_project_cover,
            programs::project_cover,
            programs::add_project_target,
            programs::discard_project_item,
            programs::save_group_version,
            programs::copy_group_version,
            list_ports,
            usb_port_snapshot,
            board_core_version,
            arduino_tool_versions,
            probe_base_mac,
            upload_sketch,
            firmware::firmware_recovery,
            firmware::restore_uploaded_firmware,
            live::open_live_pins,
            live::read_live_pins,
            live::close_live_pins,
            live::control_live_output,
            live::send_live_text,
            live::flash_live_test,
            project_settings,
            save_project_settings,
            setup::tool_status,
            setup::install_tools,
            addons::addon_status,
            addons::install_addon,
            simulator::start_simulator,
            simulator::stop_simulator,
            simulator::write_simulator,
            simulator::set_simulator_pin,
            codehelp::start_code_help,
            codehelp::send_code_help,
            codehelp::stop_code_help,
            ota::prepare_wifi_update,
            ota::find_wifi_boards,
            ota::upload_over_wifi,
            close_panel_window,
            open_project_page,
            claude::claude_access,
            claude::claude_reply
        ])
        .build(context)
        .expect("OpenMCI konnte nicht starten")
        .run(|app, event| {
            match event {
                tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } => {
                    if label == PANEL_WINDOW {
                        let _ = tauri::Emitter::emit(app, "panel-window-closed", ());
                    } else {
                        // OpenMCI ends with its main window, whatever else is open.
                        app.exit(0);
                    }
                }
                // Without this the helper programs would go on after the window is closed.
                tauri::RunEvent::Exit => {
                    app.state::<std::sync::Arc<simulator::Simulator>>().stop();
                    app.state::<std::sync::Arc<codehelp::CodeHelp>>().stop();
                }
                _ => {}
            }
        });
}
