// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{describe, hidden_command, sketch_path, toolchain::ArduinoEnv, BuildResult, SerialPort};
use serde::Deserialize;
use std::{
    io,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Deserialize, serde::Serialize, PartialEq, Debug)]
pub(crate) struct ToolVersions {
    cli: String,
    core: String,
}

pub(crate) fn core_id(fqbn: &str) -> &str {
    fqbn.match_indices(':')
        .nth(1)
        .map_or(fqbn, |(end, _)| &fqbn[..end])
}

pub(crate) fn installed_versions(fqbn: &str) -> Result<ToolVersions, String> {
    installed_versions_in(&crate::toolchain::standard(), fqbn)
}

pub(crate) fn installed_versions_in(env: &ArduinoEnv, fqbn: &str) -> Result<ToolVersions, String> {
    #[derive(Deserialize)]
    struct CliVersion {
        #[serde(rename = "VersionString")]
        version: String,
    }
    let cli: CliVersion =
        serde_json::from_str(&cli_version_in(env)?).map_err(|error| error.to_string())?;
    let package = core_id(fqbn);
    let core = installed_core_version_in(env, package)?
        .ok_or_else(|| format!("Das Boardpaket «{package}» ist nicht installiert."))?;
    Ok(ToolVersions {
        cli: cli.version,
        core,
    })
}

pub(crate) fn verify_versions(
    expected: &ToolVersions,
    actual: &ToolVersions,
) -> Result<(), String> {
    if expected == actual {
        return Ok(());
    }
    Err(format!(
        "Werkzeugversionen stimmen nicht überein. Projekt: Arduino CLI {}, Boardpaket {}. Installiert: Arduino CLI {}, Boardpaket {}. Unter «Boards» kannst du die Bindung bewusst aktualisieren.",
        expected.cli, expected.core, actual.cli, actual.core
    ))
}
#[derive(Deserialize)]
struct DetectedPort {
    port: SerialPort,
}

#[derive(Deserialize)]
struct Discovery {
    #[serde(default)]
    detected_ports: Option<Vec<DetectedPort>>,
}

#[derive(Deserialize)]
struct ArduinoPlatform {
    id: String,
    installed_version: Option<String>,
}

#[derive(Deserialize)]
struct InstalledPlatforms {
    #[serde(default)]
    platforms: Vec<ArduinoPlatform>,
}

pub(crate) fn arduino_cli() -> Command {
    arduino_cli_in(&crate::toolchain::standard())
}

pub(crate) fn arduino_cli_in(env: &ArduinoEnv) -> Command {
    let mut command = hidden_command(env.cli.clone());
    for (name, value) in &env.dirs {
        command.env(name, value);
    }
    command
}

pub(crate) const CLI_MISSING: &str = "Arduino CLI wurde nicht gefunden. Öffne «Werkzeuge einrichten» auf der Startseite.";

/// Data folder of the standard environment, where board packages and indexes live.
pub(crate) fn data_dir() -> Result<PathBuf, String> {
    let config = cli_output(arduino_cli().args(["config", "dump", "--json"]))?;
    if !config.success {
        return Err(config.stderr);
    }
    let config: serde_json::Value =
        serde_json::from_str(&config.stdout).map_err(|error| error.to_string())?;
    config
        .pointer("/config/directories/data")
        .and_then(|path| path.as_str())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA").map(|path| PathBuf::from(path).join("Arduino15"))
        })
        .ok_or_else(|| "Arduino-Datenordner fehlt.".into())
}

const SETUP_MISSING: &str = "Die Werkzeuge sind noch nicht eingerichtet. Öffne «Werkzeuge einrichten» auf der Startseite.";

/// The commands that never make the CLI download anything on its own (measured with CLI 1.6.0).
fn stays_offline(command: &Command) -> bool {
    command
        .get_args()
        .next()
        .is_some_and(|name| name == "version" || name == "config")
}

pub(crate) fn cli_output(command: &mut Command) -> Result<BuildResult, String> {
    if crate::toolchain::needs_setup() && !stays_offline(command) {
        return Err(SETUP_MISSING.into());
    }
    let output = command.output().map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            CLI_MISSING.into()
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

pub(crate) fn compile(
    path: PathBuf,
    board: &str,
    output: Option<&Path>,
) -> Result<BuildResult, String> {
    compile_in(&crate::toolchain::standard(), path, board, output, &[], &[])
}

pub(crate) fn compile_in(
    env: &ArduinoEnv,
    path: PathBuf,
    board: &str,
    output: Option<&Path>,
    arguments: &[std::ffi::OsString],
    bound_libraries: &[PathBuf],
) -> Result<BuildResult, String> {
    let folder = sketch_path(&path)?;
    if !path.is_file() {
        return Err("Die Sketch-Datei fehlt.".into());
    }
    let mut command = arduino_cli_in(env);
    command.args(["compile", "--fqbn", board]);
    let libraries = folder.join("libraries");
    if libraries.is_dir() {
        command.arg("--libraries").arg(libraries);
    }
    for libraries in bound_libraries {
        command.arg("--libraries").arg(libraries);
    }
    command.args(arguments);
    if let Some(output) = output {
        command.arg("--build-path").arg(output);
    }
    cli_output(command.arg(folder))
}

pub(crate) fn parse_ports(json: &str) -> Result<Vec<SerialPort>, String> {
    let discovery: Discovery = serde_json::from_str(json).map_err(|error| error.to_string())?;
    Ok(discovery
        .detected_ports
        .unwrap_or_default()
        .into_iter()
        .map(|entry| entry.port)
        .filter(|port| port.protocol == "serial" && !port.address.is_empty())
        .collect())
}

pub(crate) fn serial_ports() -> Result<Vec<SerialPort>, String> {
    // The port search would already download something; without board packages no port is usable.
    if crate::toolchain::needs_setup() {
        return Ok(Vec::new());
    }
    let output = cli_output(
        arduino_cli()
            .args(["board", "list", "--json"])
            // Otherwise the CLI asks api2.arduino.cc about every attached USB device. Only the
            // port data is used here, so the answer would not matter.
            .env("ARDUINO_NETWORK_CLOUD_API_SKIP_BOARD_DETECTION_CALLS", "true"),
    )?;
    if !output.success {
        return Err(format!(
            "Portsuche fehlgeschlagen. {} {}",
            output.stderr, output.stdout
        ));
    }
    let mut ports = parse_ports(&output.stdout)?;
    // A failure here only costs the extra serial numbers, never the port list.
    let serials = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|port| match port.port_type {
            serialport::SerialPortType::UsbPort(usb) => Some((port.port_name, usb.serial_number?)),
            _ => None,
        })
        .collect::<Vec<_>>();
    fill_usb_serials(&mut ports, &serials);
    #[cfg(windows)]
    for port in &mut ports {
        if let Some(hub) = usb_hub(port) {
            port.properties.insert("usbHub".into(), hub);
        }
    }
    Ok(ports)
}

/// "Port_#0002.Hub_#0029" → "0029"
fn hub_number(location: &str) -> Option<String> {
    let (_, hub) = location.split_once(".Hub_#")?;
    (!hub.is_empty() && hub.bytes().all(|byte| byte.is_ascii_digit())).then(|| hub.to_owned())
}

/// The USB hub Windows sees this port on. Boards with two serial ports on one plug carry a small
/// hub, so both ports report the same one. Read from the registry; nothing is sent to the device.
#[cfg(windows)]
fn usb_hub(port: &SerialPort) -> Option<String> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let id = |name: &str| {
        let text = port.properties.get(name)?.trim();
        let digits = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")).unwrap_or(text);
        u16::from_str_radix(digits, 16).ok()
    };
    let path = format!(r"SYSTEM\CurrentControlSet\Enum\USB\VID_{:04X}&PID_{:04X}", id("vid")?, id("pid")?);
    let model = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(path).ok()?;
    let location = |name: &str| -> Option<String> {
        hub_number(&model.open_subkey(name).ok()?.get_value::<String, _>("LocationInformation").ok()?)
    };
    let serial = port.properties.get("serialNumber").map_or("", |serial| serial.trim());
    if !serial.is_empty() && !serial.contains('\\') {
        if let Some(hub) = location(serial) {
            return Some(hub);
        }
    }
    // Without a serial number Windows makes up a name. Devices of the past stay listed, so the
    // COM port has to lead to exactly one entry.
    let mut names = model.enum_keys().flatten().filter(|name| {
        model
            .open_subkey(format!(r"{name}\Device Parameters"))
            .and_then(|key| key.get_value::<String, _>("PortName"))
            .is_ok_and(|address| address == port.address)
    });
    let name = names.next()?;
    if names.next().is_some() {
        return None;
    }
    location(&name)
}

/// Arduino CLI reports no serial number for composite USB devices such as the built-in USB port
/// of the ESP32-S3. Windows knows it, so it is filled in from there.
/// `serials` holds pairs of port address and USB serial number.
pub(crate) fn fill_usb_serials(ports: &mut [SerialPort], serials: &[(String, String)]) {
    for port in ports {
        if port
            .properties
            .get("serialNumber")
            .is_some_and(|serial| !serial.trim().is_empty())
        {
            continue;
        }
        let known = serials
            .iter()
            .find(|(address, serial)| *address == port.address && !serial.trim().is_empty());
        if let Some((_, serial)) = known {
            port.properties
                .insert("serialNumber".into(), serial.trim().into());
        }
    }
}

pub(crate) fn installed_core_version(core: &str) -> Result<Option<String>, String> {
    installed_core_version_in(&crate::toolchain::standard(), core)
}

pub(crate) fn installed_core_version_in(
    env: &ArduinoEnv,
    core: &str,
) -> Result<Option<String>, String> {
    Ok(installed_cores_in(env)?
        .into_iter()
        .find(|(id, _)| id == core)
        .map(|(_, version)| version))
}

/// Installed board packages as pairs of id and version.
pub(crate) fn installed_cores_in(env: &ArduinoEnv) -> Result<Vec<(String, String)>, String> {
    let output = cli_output(arduino_cli_in(env).args(["core", "list", "--json"]))?;
    if !output.success {
        return Err(format!(
            "Boardpakete konnten nicht gelesen werden. {} {}",
            output.stderr, output.stdout
        ));
    }
    let listing: InstalledPlatforms =
        serde_json::from_str(&output.stdout).map_err(|error| error.to_string())?;
    Ok(listing
        .platforms
        .into_iter()
        .filter_map(|item| Some((item.id, item.installed_version?)))
        .collect())
}

pub(crate) fn flash_compiled(
    path: &Path,
    port: &SerialPort,
    board: &str,
    firmware: &Path,
) -> Result<BuildResult, String> {
    flash_compiled_in(&crate::toolchain::standard(), path, port, board, firmware)
}

pub(crate) fn flash_compiled_in(
    env: &ArduinoEnv,
    path: &Path,
    port: &SerialPort,
    board: &str,
    firmware: &Path,
) -> Result<BuildResult, String> {
    if !serial_ports()?.contains(port) {
        return Err(
            "Der ausgewählte Port ist nicht mehr verfügbar. Suche die Ports erneut.".into(),
        );
    }
    cli_output(
        arduino_cli_in(env)
            .args([
                "upload",
                "--verify",
                "--fqbn",
                board,
                "--protocol",
                "serial",
            ])
            .arg(format!("--port={}", port.address))
            .arg("--input-dir")
            .arg(firmware)
            .arg(sketch_path(path)?),
    )
}

pub(crate) fn cli_version() -> Result<String, String> {
    cli_version_in(&crate::toolchain::standard())
}

pub(crate) fn cli_version_in(env: &ArduinoEnv) -> Result<String, String> {
    let result = cli_output(arduino_cli_in(env).args(["version", "--format", "json"]))?;
    if !result.success {
        return Err(format!(
            "Arduino-CLI-Version konnte nicht gelesen werden. {}",
            result.stderr
        ));
    }
    Ok(result.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_hub_number_from_the_windows_location() {
        assert_eq!(hub_number("Port_#0002.Hub_#0029").as_deref(), Some("0029"));
        assert_eq!(hub_number("0000.0014.0000.013.004.003.001.000.000"), None);
        assert_eq!(hub_number("Port_#0002.Hub_#"), None);
    }

    #[test]
    fn commands_of_an_extra_environment_use_its_own_folders() {
        let env = ArduinoEnv {
            name: "esp32-2".into(),
            cli: "C:/tc/envs/esp32-2/cli/arduino-cli.exe".into(),
            dirs: vec![("ARDUINO_DIRECTORIES_DATA", PathBuf::from("C:/tc/envs/esp32-2/data"))],
        };
        let command = arduino_cli_in(&env);
        assert_eq!(command.get_program(), "C:/tc/envs/esp32-2/cli/arduino-cli.exe");
        let vars: Vec<_> = command.get_envs().collect();
        assert_eq!(vars.len(), 1);
        assert_eq!(vars[0].0, "ARDUINO_DIRECTORIES_DATA");
        assert!(arduino_cli().get_envs().next().is_none());
    }

    #[test]
    fn only_version_and_config_may_run_before_the_setup() {
        let offline = |args: &[&str]| stays_offline(arduino_cli().args(args));
        assert!(offline(&["version", "--format", "json"]));
        assert!(offline(&["config", "dump", "--json"]));
        assert!(!offline(&["core", "list", "--json"]));
        assert!(!offline(&["board", "list", "--json"]));
        assert!(!offline(&["lib", "update-index"]));
        assert!(!offline(&[]));
    }

    #[test]
    fn binds_cli_and_board_package_versions() {
        assert_eq!(core_id("esp32:esp32:esp32s3:USBMode=hwcdc"), "esp32:esp32");
        assert_eq!(core_id("arduino:avr:uno"), "arduino:avr");
        let expected = ToolVersions {
            cli: "1.6.0".into(),
            core: "4.0.0".into(),
        };
        assert!(verify_versions(&expected, &expected).is_ok());
        assert!(verify_versions(
            &expected,
            &ToolVersions {
                core: "4.1.0".into(),
                ..expected.clone()
            }
        )
        .is_err());
        assert!(verify_versions(
            &expected,
            &ToolVersions {
                cli: "1.7.0".into(),
                ..expected.clone()
            }
        )
        .is_err());
    }
}
