// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Extensions: JSON files with templates and board descriptions. They are data only. OpenMCI
//! never runs code from an extension. Own templates and boards use the same format.

use crate::{describe, write_atomic};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::RwLock,
};
use tauri::Manager;

const FOLDER: &str = "Erweiterungen";
const API_VERSION: u32 = 1;
/// The user's own templates and boards.
const OWN_FILE: &str = "eigene.json";
const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// Ids of boards from extensions start like this, so they never hide a built-in board.
pub(crate) const BOARD_PREFIX: &str = "eigen-";

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Permission {
    Templates,
    Boards,
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extension {
    api_version: u32,
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    description: String,
    /// What the extension may add; anything else in the file is an error.
    permissions: Vec<Permission>,
    #[serde(default)]
    templates: Vec<Template>,
    #[serde(default)]
    boards: Vec<Board>,
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
struct Template {
    name: String,
    #[serde(default)]
    description: String,
    source: String,
    /// Interfaces and tasks, as in the project file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    generator: Option<serde_json::Value>,
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
struct Board {
    id: String,
    name: String,
    #[serde(default)]
    details: String,
    fqbn: String,
    /// As an entry of board-pins.json, plus an optional `picture`.
    pins: serde_json::Value,
}

#[derive(Serialize)]
pub struct Loaded {
    file: String,
    extension: Option<Extension>,
    error: Option<String>,
}

/// Boards of all extensions: id → FQBN and pin data.
static BOARDS: RwLock<Option<HashMap<String, (String, serde_json::Value)>>> = RwLock::new(None);

fn known<T>(id: &str, pick: impl Fn(&(String, serde_json::Value)) -> T) -> Option<T> {
    BOARDS.read().ok()?.as_ref()?.get(id).map(pick)
}

pub(crate) fn board_fqbn(id: &str) -> Option<String> {
    known(id, |(fqbn, _)| fqbn.clone())
}

pub(crate) fn board_pins(id: &str) -> Option<serde_json::Value> {
    known(id, |(_, pins)| pins.clone())
}

fn check_name(name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("Jeder Name muss 1 bis 60 Zeichen lang sein.".into());
    }
    Ok(())
}

fn check_fqbn(fqbn: &str) -> bool {
    let part = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-.".contains(&byte));
    let parts: Vec<_> = fqbn.splitn(4, ':').collect();
    let options = parts.get(3).is_none_or(|options| options.split(',').all(|option| option.split_once('=').is_some_and(|(name, value)| part(name) && part(value))));
    parts.len() >= 3 && parts[..3].iter().all(|text| part(text)) && options
}

fn check(extension: &Extension) -> Result<(), String> {
    if extension.api_version != API_VERSION {
        return Err(format!("Diese Erweiterung braucht die Schnittstelle {}. OpenMCI kennt {API_VERSION}.", extension.api_version));
    }
    check_name(&extension.name)?;
    for (used, permission, what) in [
        (!extension.templates.is_empty(), Permission::Templates, "Vorlagen"),
        (!extension.boards.is_empty(), Permission::Boards, "Boards"),
    ] {
        if used && !extension.permissions.contains(&permission) {
            return Err(format!("Die Erweiterung enthält {what}, verlangt dafür aber keine Berechtigung."));
        }
    }
    extension.templates.iter().try_for_each(|template| check_name(&template.name))?;
    for board in &extension.boards {
        check_name(&board.name)?;
        let id = board.id.strip_prefix(BOARD_PREFIX).unwrap_or_default();
        if id.is_empty() || id.len() > 60 || !id.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-') {
            return Err(format!("Die Kennung des Boards «{}» muss mit «{BOARD_PREFIX}» beginnen.", board.name));
        }
        if !check_fqbn(&board.fqbn) {
            return Err(format!("Das Board «{}» hat keine gültige Arduino-Kennung (FQBN).", board.name));
        }
        crate::live::check_board_pins(&board.pins).map_err(|error| format!("Die Pins des Boards «{}» sind ungültig: {error}", board.name))?;
        if let Some(picture) = board.pins.get("picture") {
            if !picture.as_str().is_some_and(|picture| picture.starts_with("data:image/svg+xml;base64,")) {
                return Err(format!("Das Bild des Boards «{}» muss eine SVG-Datei sein.", board.name));
            }
        }
    }
    Ok(())
}

fn parse(bytes: &[u8]) -> Result<Extension, String> {
    let extension = serde_json::from_slice(bytes).map_err(|error| format!("Das ist keine gültige Erweiterung: {error}"))?;
    check(&extension)?;
    Ok(extension)
}

fn read(path: &Path) -> Result<Extension, String> {
    if fs::metadata(path).map_err(describe)?.len() > MAX_BYTES {
        return Err("Die Datei ist zu gross für eine Erweiterung.".into());
    }
    parse(&fs::read(path).map_err(describe)?)
}

/// File name of an extension; the same name replaces the former version.
fn file_name(name: &str) -> Result<String, String> {
    let slug: String = name.trim().to_lowercase().chars().map(|letter| if letter.is_ascii_alphanumeric() { letter } else { '-' }).collect();
    let slug = slug.split('-').filter(|part| !part.is_empty()).collect::<Vec<_>>().join("-");
    if slug.is_empty() {
        return Err("Der Name braucht mindestens einen Buchstaben oder eine Zahl.".into());
    }
    Ok(format!("{slug}.json"))
}

fn load(folder: &Path) -> Result<Vec<Loaded>, String> {
    let entries = match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries.map_err(describe)?,
    };
    let mut loaded: Vec<Loaded> = entries
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|extension| extension == "json"))
        .map(|entry| {
            let result = read(&entry.path());
            Loaded {
                file: entry.file_name().to_string_lossy().into(),
                error: result.as_ref().err().cloned(),
                extension: result.ok(),
            }
        })
        .collect();
    loaded.sort_by(|left, right| left.file.cmp(&right.file));
    Ok(loaded)
}

fn store(folder: &Path, extension: &Extension) -> Result<(), String> {
    check(extension)?;
    fs::create_dir_all(folder).map_err(describe)?;
    let json = serde_json::to_vec_pretty(extension).map_err(|error| error.to_string())?;
    if json.len() as u64 > MAX_BYTES {
        return Err("Die Erweiterung ist zu gross.".into());
    }
    write_atomic(&folder.join(file_name(&extension.name)?), folder, &json)
}

fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|data| data.join(FOLDER)).map_err(|error| error.to_string())
}

/// Reads all extensions and makes their boards known to builds and the live test.
pub(crate) fn refresh(app: &tauri::AppHandle) -> Result<Vec<Loaded>, String> {
    let loaded = load(&folder(app)?)?;
    let boards = loaded
        .iter()
        .filter_map(|entry| entry.extension.as_ref())
        .flat_map(|extension| &extension.boards)
        .map(|board| (board.id.clone(), (board.fqbn.clone(), board.pins.clone())))
        .collect();
    *BOARDS.write().map_err(|error| error.to_string())? = Some(boards);
    Ok(loaded)
}

#[tauri::command]
pub fn load_extensions(app: tauri::AppHandle) -> Result<Vec<Loaded>, String> {
    refresh(&app)
}

/// Saves an extension made in OpenMCI, i.e. the user's own templates and boards.
#[tauri::command]
pub fn save_extension(app: tauri::AppHandle, extension: Extension) -> Result<Vec<Loaded>, String> {
    store(&folder(&app)?, &extension)?;
    refresh(&app)
}

/// Adds an extension file the user picked.
#[tauri::command]
pub fn import_extension(app: tauri::AppHandle, path: PathBuf) -> Result<Vec<Loaded>, String> {
    let extension = read(&path)?;
    let folder = folder(&app)?;
    if file_name(&extension.name)? == OWN_FILE && folder.join(OWN_FILE).exists() {
        return Err("Diese Datei würde deine eigenen Vorlagen und Boards ersetzen. Gib ihr darin einen anderen Namen.".into());
    }
    store(&folder, &extension)?;
    refresh(&app)
}

#[tauri::command]
pub fn remove_extension(app: tauri::AppHandle, file: String) -> Result<Vec<Loaded>, String> {
    let name = Path::new(&file);
    if name.components().count() != 1 || name.file_name().is_none() || !file.ends_with(".json") {
        return Err("Ungültiger Dateiname.".into());
    }
    fs::remove_file(folder(&app)?.join(name)).map_err(describe)?;
    refresh(&app)
}

/// Reads a small text file the user picked, e.g. an SVG picture of a board.
#[tauri::command]
pub fn read_picture(path: PathBuf) -> Result<String, String> {
    if !path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("svg")) || fs::metadata(&path).map_err(describe)?.len() > 500_000 {
        return Err("Wähle eine SVG-Datei mit höchstens 500 KB.".into());
    }
    let text = fs::read_to_string(&path).map_err(|_| "Die SVG-Datei lässt sich nicht lesen.")?;
    if !text.contains("<svg") {
        return Err("Das ist keine SVG-Datei.".into());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pins() -> serde_json::Value {
        json!({ "editable": [1, 2], "adc1": [1], "adc2": [], "touch": [], "dac": [], "inputOnly": [], "noPwm": [], "usbOptions": "" })
    }

    fn sample() -> serde_json::Value {
        json!({
            "apiVersion": 1, "name": "Meine Boards", "permissions": ["templates", "boards"],
            "templates": [{ "name": "Blinken", "source": "void setup() {}\nvoid loop() {}\n" }],
            "boards": [{ "id": "eigen-test", "name": "Test", "fqbn": "esp32:esp32:esp32s3:PSRAM=opi", "pins": pins() }]
        })
    }

    fn parse_value(value: &serde_json::Value) -> Result<Extension, String> {
        parse(value.to_string().as_bytes())
    }

    #[test]
    fn extensions_are_stored_and_read_again() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("neu");
        assert!(load(&folder).unwrap().is_empty());
        let extension = parse_value(&sample()).unwrap();
        store(&folder, &extension).unwrap();
        store(&folder, &extension).unwrap();
        fs::write(folder.join("kaputt.json"), "{").unwrap();
        let loaded = load(&folder).unwrap();
        assert_eq!(loaded.len(), 2);
        assert!(loaded[0].error.is_some() && loaded[0].file == "kaputt.json");
        assert_eq!(loaded[1].file, "meine-boards.json");
        assert_eq!(loaded[1].extension.as_ref().unwrap().templates[0].name, "Blinken");
    }

    #[test]
    fn extensions_may_only_contain_what_they_announce() {
        let change = |path: &str, value: serde_json::Value| {
            let mut sample = sample();
            *sample.pointer_mut(path).unwrap() = value;
            parse_value(&sample).is_err()
        };
        assert!(change("/apiVersion", json!(2)));
        assert!(change("/permissions", json!(["templates"])));
        assert!(change("/permissions", json!(["templates", "boards", "code"])));
        assert!(change("/name", json!("  ")));
        assert!(change("/boards/0/id", json!("xiao-esp32s3")));
        assert!(change("/boards/0/fqbn", json!("esp32:esp32:esp32 --help")));
        assert!(change("/boards/0/fqbn", json!("esp32:esp32")));
        assert!(change("/boards/0/pins/editable", json!([77])));
        let mut script = sample();
        script["script"] = json!("alert(1)");
        assert!(parse_value(&script).is_err());
        let mut picture = sample();
        picture["boards"][0]["pins"]["picture"] = json!("https://example.com/a.svg");
        assert!(parse_value(&picture).is_err());
    }

    #[test]
    fn file_names_come_from_the_name_only() {
        assert_eq!(file_name("../Böse Datei").unwrap(), "b-se-datei.json");
        assert!(file_name("///").is_err());
    }
}
