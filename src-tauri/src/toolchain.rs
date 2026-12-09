// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Arduino tool environments that can be installed side by side.
//!
//! The standard environment is the one the starter configures through environment variables.
//! Further environments live under `<CORE_STUDIO_TOOLCHAIN>/envs/<name>/` with their own
//! `cli/arduino-cli.exe` and `data/` folder, so two board package versions can coexist.

use crate::arduino::ToolVersions;
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
};

pub(crate) const STANDARD: &str = "standard";

/// Package index of the Espressif boards, needed to install `esp32:esp32`.
pub(crate) const ESP32_INDEX: &str =
    "https://espressif.github.io/arduino-esp32/package_esp32_index.json";

/// Where the standard environment's Arduino CLI comes from.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ToolSource {
    /// `Start-OpenMCI.cmd` or another caller set `CORE_STUDIO_ARDUINO_CLI`.
    Starter,
    /// The CLI shipped with the installer, using the managed folders below the app data.
    Bundled,
    /// Whatever `arduino-cli` the Windows PATH offers.
    Path,
}

static SOURCE: std::sync::OnceLock<ToolSource> = std::sync::OnceLock::new();

pub(crate) fn source() -> ToolSource {
    *SOURCE.get().unwrap_or(&ToolSource::Path)
}

/// True until the shipped CLI was set up once. Before that, nearly every CLI command downloads
/// package lists and helper programs on its own, so only the setup page may run them.
pub(crate) fn needs_setup() -> bool {
    source() == ToolSource::Bundled
        && !std::env::var_os("ARDUINO_DIRECTORIES_DATA")
            .is_some_and(|data| is_set_up(Path::new(&data)))
}

fn is_set_up(data: &Path) -> bool {
    ["package_index.json", "library_index.json"]
        .iter()
        .all(|file| data.join(file).is_file())
}

/// Folder of the managed tools: `CORE_STUDIO_TOOLS_HOME` or `<app data>/toolchain`.
pub(crate) fn tools_home(app_data: &Path, configured: Option<OsString>) -> PathBuf {
    configured
        .filter(|path| !path.is_empty())
        .map_or_else(|| app_data.join("toolchain"), PathBuf::from)
}

/// The newest `esptool.exe` of the installed ESP32 package, if any.
pub(crate) fn find_esptool(data: &Path) -> Option<PathBuf> {
    let name = if cfg!(windows) { "esptool.exe" } else { "esptool" };
    let entries = fs::read_dir(data.join("packages/esp32/tools/esptool_py")).ok()?;
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let version = semver::Version::parse(entry.file_name().to_str()?).ok()?;
            let tool = entry.path().join(name);
            tool.is_file().then_some((version, tool))
        })
        .max_by(|left, right| left.0.cmp(&right.0))
        .map(|(_, tool)| tool)
}

/// Variables that point the standard environment at the managed tools. Empty when the starter
/// already chose a CLI or when no CLI ships with the app.
pub(crate) fn managed_env_vars(
    starter_cli: bool,
    bundled_cli: &Path,
    home: &Path,
) -> Vec<(&'static str, OsString)> {
    if starter_cli || !bundled_cli.is_file() {
        return Vec::new();
    }
    let data = home.join("data");
    let mut vars = vec![
        ("CORE_STUDIO_ARDUINO_CLI", bundled_cli.into()),
        ("ARDUINO_DIRECTORIES_DATA", data.clone().into()),
        ("ARDUINO_DIRECTORIES_DOWNLOADS", home.join("downloads").into()),
        ("ARDUINO_DIRECTORIES_USER", home.join("user").into()),
        ("ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS", ESP32_INDEX.into()),
        ("CORE_STUDIO_TOOLCHAIN", home.into()),
    ];
    if let Some(esptool) = find_esptool(&data) {
        vars.push(("CORE_STUDIO_ESPTOOL", esptool.into()));
    }
    vars
}

/// Runs once in `main` before any thread starts: uses the CLI shipped with the installer unless
/// the starter configured one. Without either, `arduino-cli` from PATH stays in use.
pub(crate) fn configure_startup(context: &tauri::Context<tauri::Wry>) {
    let starter = std::env::var_os("CORE_STUDIO_ARDUINO_CLI").is_some_and(|cli| !cli.is_empty());
    let resources =
        tauri::utils::platform::resource_dir(context.package_info(), &tauri::Env::default());
    let app_data = std::env::var_os("LOCALAPPDATA")
        .map(|path| PathBuf::from(path).join(&context.config().identifier));
    let (Ok(resources), Some(app_data)) = (resources, app_data) else {
        let _ = SOURCE.set(if starter { ToolSource::Starter } else { ToolSource::Path });
        return;
    };
    let home = tools_home(&app_data, std::env::var_os("CORE_STUDIO_TOOLS_HOME"));
    let vars = managed_env_vars(starter, &resources.join("tools").join(cli_name()), &home);
    let source = if starter {
        ToolSource::Starter
    } else if vars.is_empty() {
        ToolSource::Path
    } else {
        ToolSource::Bundled
    };
    for (name, value) in vars {
        std::env::set_var(name, value);
    }
    let _ = SOURCE.set(source);
}

fn cli_name() -> &'static str {
    if cfg!(windows) { "arduino-cli.exe" } else { "arduino-cli" }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ArduinoEnv {
    pub name: String,
    pub cli: OsString,
    /// Directory variables set on every command; empty for the standard environment,
    /// which inherits the process environment.
    pub dirs: Vec<(&'static str, PathBuf)>,
}

pub(crate) fn standard() -> ArduinoEnv {
    ArduinoEnv {
        name: STANDARD.into(),
        cli: std::env::var_os("CORE_STUDIO_ARDUINO_CLI").unwrap_or_else(|| "arduino-cli".into()),
        dirs: Vec::new(),
    }
}

fn cli_file(folder: &Path) -> PathBuf {
    folder.join("cli").join(cli_name())
}

/// Extra environments below `root/envs`, sorted by name. Folders without a CLI are skipped.
pub(crate) fn extra_envs(root: &Path) -> Vec<ArduinoEnv> {
    let Ok(entries) = fs::read_dir(root.join("envs")) else {
        return Vec::new();
    };
    let mut envs: Vec<ArduinoEnv> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let folder = entry.path();
            let name = entry.file_name().to_str()?.to_owned();
            if name == STANDARD || !cli_file(&folder).is_file() {
                return None;
            }
            Some(ArduinoEnv {
                name,
                cli: cli_file(&folder).into_os_string(),
                dirs: vec![
                    ("ARDUINO_DIRECTORIES_DATA", folder.join("data")),
                    ("ARDUINO_DIRECTORIES_DOWNLOADS", folder.join("downloads")),
                ],
            })
        })
        .collect();
    envs.sort_by(|left, right| left.name.cmp(&right.name));
    envs
}

/// The standard environment first, then all extra environments.
pub(crate) fn arduino_envs() -> Vec<ArduinoEnv> {
    let mut envs = vec![standard()];
    if let Some(root) = std::env::var_os("CORE_STUDIO_TOOLCHAIN") {
        envs.extend(extra_envs(Path::new(&root)));
    }
    envs
}

pub(crate) fn env_by_name(name: Option<&str>) -> Result<ArduinoEnv, String> {
    let name = name.unwrap_or(STANDARD);
    arduino_envs()
        .into_iter()
        .find(|env| env.name == name)
        .ok_or_else(|| format!("Die Werkzeugumgebung «{name}» dieses Builds ist nicht mehr vorhanden."))
}

/// Picks the environment for a build. Without a binding the first (standard) environment is used.
/// With a binding the first environment whose installed versions match it wins.
pub(crate) fn select_env(
    binding: Option<&ToolVersions>,
    envs: Vec<ArduinoEnv>,
    versions_of: impl Fn(&ArduinoEnv) -> Result<ToolVersions, String>,
) -> Result<ArduinoEnv, String> {
    let Some(expected) = binding else {
        return envs.into_iter().next().ok_or_else(|| "Keine Arduino-Umgebung gefunden.".into());
    };
    let mut first_error = None;
    for env in envs {
        match versions_of(&env) {
            Ok(actual) if actual == *expected => return Ok(env),
            Ok(actual) => {
                first_error.get_or_insert_with(|| {
                    crate::arduino::verify_versions(expected, &actual).unwrap_err()
                });
            }
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }
    }
    Err(first_error.unwrap_or_else(|| "Keine Arduino-Umgebung gefunden.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(name: &str) -> ArduinoEnv {
        ArduinoEnv { name: name.into(), cli: name.into(), dirs: Vec::new() }
    }

    fn versions(core: &str) -> ToolVersions {
        serde_json::from_value(serde_json::json!({ "cli": "1.6.0", "core": core })).unwrap()
    }

    #[test]
    fn picks_the_environment_that_matches_the_binding() {
        let lookup = |env: &ArduinoEnv| match env.name.as_str() {
            "standard" => Ok(versions("3.3.0")),
            "esp32-2" => Ok(versions("2.0.17")),
            _ => Err("kaputt".to_string()),
        };
        let all = || vec![env("standard"), env("broken"), env("esp32-2")];
        assert_eq!(select_env(None, all(), lookup).unwrap().name, "standard");
        assert_eq!(select_env(Some(&versions("3.3.0")), all(), lookup).unwrap().name, "standard");
        assert_eq!(select_env(Some(&versions("2.0.17")), all(), lookup).unwrap().name, "esp32-2");
        let error = select_env(Some(&versions("1.0.0")), all(), lookup).unwrap_err();
        assert!(error.contains("Boardpaket 1.0.0"), "{error}");
    }

    #[test]
    fn finds_extra_environments_with_their_own_data_folder() {
        let root = tempfile::tempdir().unwrap();
        let second = root.path().join("envs").join("esp32-2");
        fs::create_dir_all(second.join("cli")).unwrap();
        fs::write(cli_file(&second), b"").unwrap();
        fs::create_dir_all(root.path().join("envs").join("empty")).unwrap();

        let envs = extra_envs(root.path());
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].name, "esp32-2");
        assert_eq!(envs[0].dirs[0], ("ARDUINO_DIRECTORIES_DATA", second.join("data")));
        assert!(extra_envs(&root.path().join("missing")).is_empty());
    }

    #[test]
    fn managed_tools_only_without_starter_and_with_a_bundled_cli() {
        let root = tempfile::tempdir().unwrap();
        let cli = root.path().join("tools").join(cli_name());
        let home = root.path().join("home mit Leerzeichen");
        assert!(managed_env_vars(false, &cli, &home).is_empty(), "kein CLI mitgeliefert");

        fs::create_dir_all(cli.parent().unwrap()).unwrap();
        fs::write(&cli, b"").unwrap();
        assert!(managed_env_vars(true, &cli, &home).is_empty(), "Starter hat Vorrang");

        let vars = managed_env_vars(false, &cli, &home);
        let value = |name: &str| vars.iter().find(|(key, _)| *key == name).map(|(_, value)| value.clone());
        assert_eq!(value("CORE_STUDIO_ARDUINO_CLI"), Some(cli.clone().into()));
        assert_eq!(value("ARDUINO_DIRECTORIES_DATA"), Some(home.join("data").into()));
        assert_eq!(value("ARDUINO_DIRECTORIES_USER"), Some(home.join("user").into()));
        assert_eq!(value("ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS"), Some(ESP32_INDEX.into()));
        assert_eq!(value("CORE_STUDIO_ESPTOOL"), None, "ESP32-Paket fehlt noch");
    }

    #[test]
    fn picks_the_newest_esptool() {
        let data = tempfile::tempdir().unwrap();
        let tools = data.path().join("packages/esp32/tools/esptool_py");
        let name = if cfg!(windows) { "esptool.exe" } else { "esptool" };
        for version in ["4.9.0", "5.3.1", "5.10.0"] {
            fs::create_dir_all(tools.join(version)).unwrap();
            fs::write(tools.join(version).join(name), b"").unwrap();
        }
        fs::create_dir_all(tools.join("6.0.0")).unwrap(); // ohne Programm
        fs::create_dir_all(tools.join("kaputt")).unwrap();
        assert_eq!(find_esptool(data.path()), Some(tools.join("5.10.0").join(name)));
        assert_eq!(find_esptool(&data.path().join("leer")), None);
    }

    #[test]
    fn counts_as_set_up_only_with_both_indexes() {
        let data = tempfile::tempdir().unwrap();
        assert!(!is_set_up(data.path()));
        fs::write(data.path().join("package_index.json"), b"{}").unwrap();
        assert!(!is_set_up(data.path()));
        fs::write(data.path().join("library_index.json"), b"{}").unwrap();
        assert!(is_set_up(data.path()));
    }

    #[test]
    fn tools_home_follows_the_override() {
        let app = Path::new("C:/data/ch.corestudio.desktop");
        assert_eq!(tools_home(app, None), app.join("toolchain"));
        assert_eq!(tools_home(app, Some("".into())), app.join("toolchain"));
        assert_eq!(tools_home(app, Some("D:/Mein Test".into())), PathBuf::from("D:/Mein Test"));
    }
}
