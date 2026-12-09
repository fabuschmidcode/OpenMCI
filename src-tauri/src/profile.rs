// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! How a sketch is compiled: build profile, compiler flags, board options and the library
//! versions it is bound to. Everything comes from `core-studio.json` of the sketch.

use crate::{arduino::cli_output, describe, ProjectSettings};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Optimize {
    /// Whatever the board package uses on its own.
    #[default]
    Standard,
    Size,
    Speed,
    Debug,
}

#[derive(Clone, Default, Deserialize, Serialize, PartialEq, Debug)]
pub struct Profile {
    pub name: String,
    #[serde(default)]
    pub optimize: Optimize,
    /// Further compiler flags, separated by spaces.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub flags: String,
}

/// Always there; a profile of the same name in the project file replaces it.
pub(crate) fn built_in() -> Vec<Profile> {
    vec![
        Profile { name: "Debug".into(), optimize: Optimize::Debug, flags: "-DDEBUG=1".into() },
        Profile { name: "Release".into(), optimize: Optimize::Size, flags: "-DNDEBUG".into() },
    ]
}

/// Only plain compiler switches. Flags that load code or touch files stay out, because a
/// project from someone else could carry them.
fn check_flags(flags: &str) -> Result<(), String> {
    for flag in flags.split_whitespace() {
        let harmless = flag.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_=.+".contains(&byte));
        let known = ["-D", "-U", "-O", "-W", "-f", "-g", "-std="].iter().any(|start| flag.starts_with(start));
        let risky = ["-fplugin", "-fprofile", "-fdump", "-fsanitize"].iter().any(|start| flag.starts_with(start));
        if !harmless || !known || risky {
            return Err(format!("Der Compiler-Schalter «{flag}» ist nicht erlaubt. Möglich sind -D, -U, -O, -W, -f, -g und -std=."));
        }
    }
    Ok(())
}

fn option_part(text: &str) -> bool {
    !text.is_empty() && text.len() <= 64 && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-.".contains(&byte))
}

/// Checked when the settings are saved and again before every build.
pub(crate) fn check(settings: &ProjectSettings) -> Result<(), String> {
    for profile in &settings.profiles {
        if profile.name.trim().is_empty() || profile.name.chars().count() > 40 {
            return Err("Jedes Build-Profil braucht einen Namen mit höchstens 40 Zeichen.".into());
        }
        check_flags(&profile.flags)?;
    }
    for (name, value) in settings.board_options.values().flatten() {
        if !option_part(name) || !option_part(value) {
            return Err(format!("Die Boardoption «{name}» ist ungültig."));
        }
    }
    for (name, version) in &settings.libraries {
        folder_name(name, version)?;
    }
    selected(settings).map(|_| ())
}

/// The profile to build with; `None` is the normal build of the board package.
pub(crate) fn selected(settings: &ProjectSettings) -> Result<Option<Profile>, String> {
    if settings.active_profile.is_empty() {
        return Ok(None);
    }
    settings
        .profiles
        .iter()
        .cloned()
        .chain(built_in())
        .find(|profile| profile.name == settings.active_profile)
        .map(Some)
        .ok_or_else(|| format!("Das Build-Profil «{}» gibt es nicht.", settings.active_profile))
}

/// Arguments of `arduino-cli compile` for a profile.
pub(crate) fn arguments(profile: &Profile, fqbn: &str) -> Vec<OsString> {
    let level = match profile.optimize {
        Optimize::Standard => "",
        Optimize::Size => "-Os",
        Optimize::Speed => "-O2",
        Optimize::Debug => "-Og -g3",
    };
    let mut extra = profile.flags.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut properties = Vec::new();
    if !level.is_empty() {
        if fqbn.starts_with("esp32:esp32:") {
            properties.push(format!("compiler.optimization_flags={level}"));
        } else {
            // Other packages fix the level in their own flags; the last one on the line counts.
            extra = format!("{level} {extra}").trim().to_owned();
        }
    }
    if !extra.is_empty() {
        properties.push(format!("compiler.c.extra_flags={extra}"));
        properties.push(format!("compiler.cpp.extra_flags={extra}"));
    }
    properties
        .into_iter()
        .flat_map(|property| [OsString::from("--build-property"), property.into()])
        .collect()
}

/// Adds board options to a FQBN; a chosen option replaces the one of the board profile.
pub(crate) fn with_board_options(fqbn: &str, chosen: &BTreeMap<String, String>) -> String {
    let parts: Vec<&str> = fqbn.splitn(4, ':').collect();
    let mut options: BTreeMap<&str, &str> = parts
        .get(3)
        .into_iter()
        .flat_map(|options| options.split(','))
        .filter_map(|option| option.split_once('='))
        .collect();
    options.extend(chosen.iter().map(|(name, value)| (name.as_str(), value.as_str())));
    let board = parts[..parts.len().min(3)].join(":");
    if options.is_empty() {
        return board;
    }
    let options: Vec<_> = options.into_iter().map(|(name, value)| format!("{name}={value}")).collect();
    format!("{board}:{}", options.join(","))
}

/// The FQBN a sketch is really built with.
pub(crate) fn effective_fqbn(settings: &ProjectSettings, fqbn: &str) -> String {
    let same_board = crate::profile_fqbn(&settings.board).is_ok_and(|own| own == fqbn);
    match settings.board_options.get(&settings.board) {
        Some(chosen) if same_board => with_board_options(fqbn, chosen),
        _ => fqbn.to_owned(),
    }
}

// ---- Library versions -------------------------------------------------------------------

static STORE: Mutex<()> = Mutex::new(());

fn folder_name(name: &str, version: &str) -> Result<String, String> {
    let plain = |text: &str| {
        !text.is_empty()
            && text.len() <= 100
            && !text.starts_with(['.', ' ', '-'])
            && !text.ends_with(['.', ' '])
            && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b" _-.+".contains(&byte))
    };
    if !plain(name) || !plain(version) {
        return Err(format!("Die Bibliothek «{name} {version}» hat einen ungültigen Namen."));
    }
    Ok(format!("{name}@{version}"))
}

/// Folder with all bound library versions, next to the normal Arduino user folder.
fn store_root() -> Result<PathBuf, String> {
    std::env::var_os("ARDUINO_DIRECTORIES_USER")
        .map(PathBuf::from)
        .and_then(|user| user.parent().map(Path::to_path_buf))
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|path| PathBuf::from(path).join("ch.corestudio.desktop")))
        .map(|folder| folder.join("libstore"))
        .ok_or_else(|| "Der Ordner für Bibliotheksversionen wurde nicht gefunden.".into())
}

/// Library folders for a build. A missing version is an error and never downloaded on its own.
pub(crate) fn library_folders(root: &Path, libraries: &BTreeMap<String, String>) -> Result<Vec<PathBuf>, String> {
    libraries
        .iter()
        .map(|(name, version)| {
            let folder = root.join(folder_name(name, version)?).join("libraries");
            if folder.is_dir() {
                Ok(folder)
            } else {
                Err(format!("Dieser Sketch braucht {name} {version}. Öffne «Bibliotheken» und lade die Version herunter."))
            }
        })
        .collect()
}

pub(crate) fn bound_libraries(settings: &ProjectSettings) -> Result<Vec<PathBuf>, String> {
    if settings.libraries.is_empty() {
        return Ok(Vec::new());
    }
    library_folders(&store_root()?, &settings.libraries)
}

fn store_library(root: &Path, name: &str, version: &str) -> Result<(), String> {
    let _guard = STORE.lock().map_err(|error| error.to_string())?;
    let target = root.join(folder_name(name, version)?);
    if target.join("libraries").is_dir() {
        return Ok(());
    }
    fs::create_dir_all(root).map_err(describe)?;
    let staging = tempfile::tempdir_in(root).map_err(describe)?;
    // The dependencies land in the same folder, so the bound set stays together.
    let result = cli_output(
        crate::arduino::arduino_cli()
            .env("ARDUINO_DIRECTORIES_USER", staging.path())
            .args(["lib", "install", "--"])
            .arg(format!("{name}@{version}")),
    )?;
    if !result.success || !staging.path().join("libraries").is_dir() {
        return Err(format!("{name} {version} konnte nicht geladen werden. {} {}", result.stderr.trim(), result.stdout.trim()));
    }
    fs::rename(staging.path(), &target).map_err(describe)
}

/// Downloads a library version into the store. The sketch is bound to it by its settings.
#[tauri::command]
pub async fn store_library_version(name: String, version: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || store_library(&store_root()?, &name, &version))
        .await
        .map_err(|error| error.to_string())?
}

/// Names of the bound versions that are not on this PC, as `Name@1.2.3`.
#[tauri::command]
pub fn missing_library_versions(libraries: BTreeMap<String, String>) -> Result<Vec<String>, String> {
    let root = store_root()?;
    libraries
        .iter()
        .map(|(name, version)| folder_name(name, version))
        .filter(|folder| !folder.as_ref().is_ok_and(|folder| root.join(folder).join("libraries").is_dir()))
        .collect()
}

// ---- Board options ----------------------------------------------------------------------

#[derive(Deserialize)]
struct Details {
    #[serde(default)]
    config_options: Vec<BoardOption>,
}

#[derive(Deserialize, Serialize)]
pub struct BoardOption {
    option: String,
    option_label: String,
    values: Vec<OptionValue>,
}

#[derive(Deserialize, Serialize)]
struct OptionValue {
    value: String,
    value_label: String,
    #[serde(default)]
    selected: bool,
}

/// Options of a board such as partition scheme, flash and PSRAM.
#[tauri::command]
pub async fn board_options(board: String) -> Result<Vec<BoardOption>, String> {
    let fqbn = crate::profile_fqbn(&board)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = cli_output(crate::arduino::arduino_cli().args(["board", "details", "--json", "--fqbn", &fqbn]))?;
        if !result.success {
            return Err(format!("Die Boardoptionen konnten nicht gelesen werden. {}", result.stderr));
        }
        let details: Details = serde_json::from_str(&result.stdout).map_err(|error| error.to_string())?;
        // Erasing everything is a one-time action and must not sit in a project file unnoticed.
        Ok(details.config_options.into_iter().filter(|option| option.option != "EraseFlash").collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect()
    }

    #[test]
    fn options_of_the_sketch_replace_those_of_the_board() {
        assert_eq!(with_board_options("esp32:esp32:XIAO", &map(&[])), "esp32:esp32:XIAO");
        assert_eq!(with_board_options("esp32:esp32:XIAO", &map(&[("PSRAM", "opi")])), "esp32:esp32:XIAO:PSRAM=opi");
        assert_eq!(
            with_board_options("esp32:esp32:s3:PSRAM=disabled,USBMode=hwcdc", &map(&[("PSRAM", "opi")])),
            "esp32:esp32:s3:PSRAM=opi,USBMode=hwcdc"
        );
    }

    #[test]
    fn profiles_become_compiler_arguments() {
        let debug = &built_in()[0];
        let text = |fqbn: &str, profile: &Profile| {
            arguments(profile, fqbn).into_iter().map(|part| part.into_string().unwrap()).collect::<Vec<_>>()
        };
        let esp = text("esp32:esp32:XIAO", debug);
        assert_eq!(esp[1], "compiler.optimization_flags=-Og -g3");
        assert_eq!(esp[3], "compiler.c.extra_flags=-DDEBUG=1");
        assert_eq!(text("arduino:avr:uno", debug)[3], "compiler.cpp.extra_flags=-Og -g3 -DDEBUG=1");
        assert!(text("esp32:esp32:XIAO", &Profile::default()).is_empty());
    }

    #[test]
    fn unknown_profiles_and_risky_flags_stop_the_build() {
        let mut settings = ProjectSettings { active_profile: "Debug".into(), ..Default::default() };
        check(&settings).unwrap();
        assert_eq!(selected(&settings).unwrap().unwrap().optimize, Optimize::Debug);
        settings.profiles = vec![Profile { name: "Debug".into(), optimize: Optimize::Speed, flags: String::new() }];
        assert_eq!(selected(&settings).unwrap().unwrap().optimize, Optimize::Speed);
        settings.active_profile = "Fehlt".into();
        assert!(check(&settings).is_err());
        settings.active_profile.clear();
        for flags in ["-fplugin=x.dll", "@file", "-o x", "-Wl,-x", "-DX=\"a b\"", "-include x.h", "-"] {
            settings.profiles[0].flags = flags.into();
            assert!(check(&settings).is_err(), "{flags}");
        }
        settings.profiles[0].flags = "-DLEVEL=3 -Wall -std=gnu++20 -O3".into();
        check(&settings).unwrap();
    }

    #[test]
    fn bound_versions_lie_side_by_side_and_a_missing_one_is_named() {
        let root = tempfile::tempdir().unwrap();
        for version in ["6.21.5", "7.0.4"] {
            fs::create_dir_all(root.path().join(format!("ArduinoJson@{version}")).join("libraries")).unwrap();
        }
        let old = library_folders(root.path(), &map(&[("ArduinoJson", "6.21.5")])).unwrap();
        let new = library_folders(root.path(), &map(&[("ArduinoJson", "7.0.4")])).unwrap();
        assert_ne!(old, new);
        let error = library_folders(root.path(), &map(&[("ArduinoJson", "1.0.0")])).unwrap_err();
        assert!(error.contains("ArduinoJson 1.0.0"), "{error}");
        assert!(folder_name("..", "1").is_err() && folder_name("a/b", "1").is_err() && folder_name("a", "..\\x").is_err());
    }
}
