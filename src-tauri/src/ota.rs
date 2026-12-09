// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Update over Wi-Fi: prepares the file with the Wi-Fi password, finds boards in the home network
//! and sends a program to one of them. Only Espressif's own tool talks to the board.

use crate::{arduino, describe, firmware, hidden_command, sketch_path, write_atomic, BuildResult};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};

const SECRETS: &str = "wlan_geheim.h";
const PASSWORD: &str = "UPDATE_PASSWORT";
const TEMPLATE: &str = "// Nur für dich: Diese Datei gehört weder ins Git noch zu anderen Leuten.\n\
#pragma once\n\
// Name und Passwort deines WLANs. Leer lassen, wenn dein Programm sich selbst verbindet.\n\
#define WLAN_NAME \"\"\n\
#define WLAN_PASSWORT \"\"\n\
// Schützt dein Board vor fremden Programmen. Mindestens 8 Zeichen, frei erfunden.\n\
#define UPDATE_PASSWORT \"\"\n";

/// Creates the file for the Wi-Fi password once and keeps it out of Git.
fn prepare(path: &Path) -> Result<PathBuf, String> {
    let folder = sketch_path(path)?;
    let secrets = folder.join(SECRETS);
    if !secrets.exists() {
        write_atomic(&secrets, folder, TEMPLATE.as_bytes())?;
    }
    let ignore = folder.join(".gitignore");
    let mut listed = match fs::read_to_string(&ignore) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(describe(error)),
    };
    if !listed.lines().any(|line| line.trim() == SECRETS) {
        if !listed.is_empty() && !listed.ends_with('\n') {
            listed.push('\n');
        }
        listed.push_str(SECRETS);
        listed.push('\n');
        write_atomic(&ignore, folder, listed.as_bytes())?;
    }
    Ok(secrets)
}

#[tauri::command]
pub fn prepare_wifi_update(path: PathBuf) -> Result<PathBuf, String> {
    prepare(&path)
}

/// The value of `#define UPDATE_PASSWORT "…"`.
fn password(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let value = line.trim().strip_prefix("#define")?.trim_start().strip_prefix(PASSWORD)?;
        if !value.starts_with(char::is_whitespace) {
            return None;
        }
        let value = value.trim_start().strip_prefix('"')?;
        let mut result = String::new();
        let mut characters = value.chars();
        loop {
            match characters.next()? {
                '"' => return Some(result),
                '\\' => result.push(characters.next()?),
                character => result.push(character),
            }
        }
    })
}

/// An IP address or host name. Anything else could be taken for an option of the tool.
fn valid_address(address: &str) -> bool {
    !address.is_empty()
        && address.len() <= 253
        && address.split('.').all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

#[derive(Debug, PartialEq, Serialize)]
pub struct WifiBoard {
    address: String,
    name: String,
}

fn wifi_boards(json: &str) -> Result<Vec<WifiBoard>, String> {
    let found: serde_json::Value = serde_json::from_str(json).map_err(|error| error.to_string())?;
    let ports = found["detected_ports"].as_array().cloned().unwrap_or_default();
    Ok(ports
        .iter()
        .map(|entry| &entry["port"])
        .filter(|port| port["protocol"] == "network")
        .filter_map(|port| {
            let address = port["address"].as_str().filter(|address| valid_address(address))?;
            let name = port["properties"]["hostname"].as_str().or(port["label"].as_str()).unwrap_or(address);
            Some(WifiBoard { address: address.into(), name: name.trim_end_matches('.').into() })
        })
        .collect())
}

#[tauri::command]
pub async fn find_wifi_boards() -> Result<Vec<WifiBoard>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let result = arduino::cli_output(
            arduino::arduino_cli()
                .args(["board", "list", "--json", "--discovery-timeout", "5s"])
                .env("ARDUINO_NETWORK_CLOUD_API_SKIP_BOARD_DETECTION_CALLS", "true"),
        )?;
        if result.success { wifi_boards(&result.stdout) } else { Err(result.stderr) }
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Espressif's tool for updates over Wi-Fi, from the newest installed ESP32 package.
fn find_espota(data: &Path) -> Option<PathBuf> {
    let versions = fs::read_dir(data.join("packages/esp32/hardware/esp32")).ok()?;
    let mut found: Vec<_> = versions
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("tools").join(if cfg!(windows) { "espota.exe" } else { "espota.py" }))
        .filter(|tool| tool.is_file())
        .collect();
    found.sort();
    found.pop()
}

fn send(espota: &Path, address: &str, port: u16, password: &str, program: &Path) -> Result<BuildResult, String> {
    let output = hidden_command(espota.into())
        .args(["-i", address, "-p", &port.to_string(), "-r"])
        .arg(format!("--auth={password}"))
        .arg("-f")
        .arg(program)
        .output()
        .map_err(describe)?;
    // The tool reports everything as an error text, its progress included.
    let mut text = String::from_utf8_lossy(&output.stderr).into_owned();
    if !password.is_empty() {
        text = text.replace(password, "***");
    }
    let last = text.split(['\r', '\n']).map(str::trim).filter(|line| !line.is_empty() && !line.starts_with("Uploading")).collect::<Vec<_>>().join("\n");
    let success = output.status.success();
    let hint = "\nDas Board hat das Programm nicht angenommen. Prüfe, ob es läuft, ob die Adresse stimmt und ob die Windows-Firewall «espota» im privaten Netz erlaubt.";
    Ok(BuildResult {
        success,
        stdout: String::new(),
        stderr: if success { String::new() } else { format!("{last}{hint}") },
    })
}

/// Builds the sketch and sends it to a board over Wi-Fi.
#[tauri::command]
pub async fn upload_over_wifi(app: tauri::AppHandle, path: PathBuf, board: String, address: String) -> Result<BuildResult, String> {
    let fqbn = crate::profile_fqbn(&board)?;
    let archive = firmware::archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !fqbn.starts_with("esp32:") {
            return Err("Das Update über WLAN gibt es nur auf ESP32-Boards.".into());
        }
        if !valid_address(&address) {
            return Err("Das ist keine gültige Adresse.".into());
        }
        let folder = sketch_path(&path)?;
        let secrets = fs::read_to_string(folder.join(SECRETS)).map_err(|_| format!("«{SECRETS}» fehlt im Sketch."))?;
        let password = password(&secrets)
            .filter(|password| password.len() >= 8)
            .ok_or_else(|| format!("Trage in «{SECRETS}» ein {PASSWORD} mit mindestens 8 Zeichen ein."))?;
        let espota = find_espota(&arduino::data_dir()?).ok_or("Das Werkzeug für Updates über WLAN fehlt im ESP32-Boardpaket.")?;
        let (mut result, build) = firmware::build_and_archive(&archive, path.clone(), &fqbn)?;
        let Some(build) = build else { return Ok(result) };
        build.verify()?;
        let name = path.file_name().ok_or("Ungültiger Sketchname.")?.to_string_lossy();
        let program = build.artifacts.join(format!("{name}.bin"));
        if !program.is_file() {
            return Err("Im Build fehlt das Programm für das Update.".into());
        }
        let sent = send(&espota, &address, 3232, &password, &program)?;
        result.success = sent.success;
        result.stderr.push_str(&sent.stderr);
        if sent.success {
            result.stdout.push_str(&format!("\nProgramm über WLAN an {address} gesendet.\n"));
        }
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_secrets_are_written_once_and_kept_out_of_git() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("Blink");
        fs::create_dir(&folder).unwrap();
        let sketch = folder.join("Blink.ino");
        fs::write(&sketch, "").unwrap();
        fs::write(folder.join(".gitignore"), "build").unwrap();
        let secrets = prepare(&sketch).unwrap();
        assert!(password(&fs::read_to_string(&secrets).unwrap()).unwrap().is_empty());
        fs::write(&secrets, "eigenes").unwrap();
        prepare(&sketch).unwrap();
        assert_eq!(fs::read_to_string(&secrets).unwrap(), "eigenes");
        assert_eq!(fs::read_to_string(folder.join(".gitignore")).unwrap(), "build\nwlan_geheim.h\n");
        assert!(prepare(&temp.path().join("Fremd.ino")).is_err());
    }

    #[test]
    fn reads_the_password_as_the_compiler_does() {
        assert_eq!(password("#pragma once\n  #define  UPDATE_PASSWORT\t\"a\\\"b\\\\c\" // x\n").unwrap(), "a\"b\\c");
        for text in ["", "#define UPDATE_PASSWORT2 \"x\"", "// #define UPDATE_PASSWORT \"x\"", "#define UPDATE_PASSWORT x", "#define UPDATE_PASSWORT \"x"] {
            assert!(password(text).is_none(), "{text}");
        }
    }

    #[test]
    fn an_address_is_never_an_option() {
        for good in ["192.168.1.5", "mein-esp.local", "esp"] {
            assert!(valid_address(good), "{good}");
        }
        for bad in ["", "-r", "a b", "a..b", "x-", "a/b", "ä.ch", "a;b"] {
            assert!(!valid_address(bad), "{bad}");
        }
    }

    #[test]
    fn finds_only_boards_in_the_network() {
        let boards = wifi_boards(
            r#"{"detected_ports":[{"port":{"protocol":"serial","address":"COM3"}},
                {"port":{"protocol":"network","address":"192.168.1.5","label":"x","properties":{"hostname":"esp32s3-1.local."}}},
                {"port":{"protocol":"network","address":"-r"}}]}"#,
        )
        .unwrap();
        assert_eq!(boards, [WifiBoard { address: "192.168.1.5".into(), name: "esp32s3-1.local".into() }]);
        assert!(wifi_boards("{}").unwrap().is_empty());
    }

    /// Sends a file to a stand-in for a board: `cargo test -- --ignored real_wifi_update`.
    #[test]
    #[ignore]
    fn real_wifi_update_reaches_a_board() {
        use std::{io::Read, io::Write, net::{TcpStream, UdpSocket}, time::Duration};
        let espota = find_espota(&arduino::data_dir().unwrap()).unwrap();
        let temp = tempfile::tempdir().unwrap();
        let program = temp.path().join("mit platz.bin");
        let bytes: Vec<u8> = (0..200_000u32).map(|value| value as u8).collect();
        fs::write(&program, &bytes).unwrap();
        for accepts in [true, false] {
            let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
            let port = socket.local_addr().unwrap().port();
            let board = std::thread::spawn(move || {
                let mut buffer = [0; 512];
                let mut receive = || {
                    let (length, from) = socket.recv_from(&mut buffer).unwrap();
                    (String::from_utf8_lossy(&buffer[..length]).into_owned(), from)
                };
                let (invitation, from) = receive();
                let numbers: Vec<usize> = invitation.split(' ').take(3).map(|part| part.parse().unwrap()).collect();
                socket.send_to(format!("AUTH {}", "a".repeat(64)).as_bytes(), from).unwrap();
                let (answer, from) = receive();
                assert!(answer.starts_with("200 "), "{answer}");
                if !accepts {
                    socket.send_to(b"Authentication Failed", from).unwrap();
                    return Vec::new();
                }
                socket.send_to(b"OK", from).unwrap();
                let mut stream = TcpStream::connect(("127.0.0.1", numbers[1] as u16)).unwrap();
                let mut received = Vec::new();
                let mut chunk = [0; 4096];
                while received.len() < numbers[2] {
                    let length = stream.read(&mut chunk).unwrap();
                    assert!(length > 0);
                    received.extend_from_slice(&chunk[..length]);
                    stream.write_all(format!("{length}").as_bytes()).unwrap();
                }
                stream.write_all(b"OK").unwrap();
                std::thread::sleep(Duration::from_millis(500));
                received
            });
            let result = send(&espota, "127.0.0.1", port, "geheim-123", &program).unwrap();
            assert_eq!(result.success, accepts, "{}", result.stderr);
            assert!(!result.stderr.contains("geheim-123"));
            let received = board.join().unwrap();
            assert!(!accepts || received == bytes);
        }
    }
}
