// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{
    arduino::{arduino_cli, cli_output},
    describe, BuildResult,
};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::BufReader,
    path::{Path, PathBuf},
    sync::Mutex,
};

static LIBRARY_WRITES: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
struct Catalogue {
    libraries: Vec<Release>,
}

#[derive(Deserialize)]
struct Release {
    name: String,
    version: String,
    #[serde(default)]
    sentence: String,
    #[serde(default)]
    architectures: Vec<String>,
    #[serde(default, rename = "providesIncludes")]
    includes: Vec<String>,
}

#[derive(Serialize)]
pub struct Library {
    name: String,
    description: String,
    versions: Vec<String>,
}

#[derive(Deserialize)]
struct InstalledList {
    #[serde(default)]
    installed_libraries: Option<Vec<InstalledEntry>>,
}

#[derive(Deserialize)]
struct InstalledEntry {
    library: InstalledLibrary,
}

#[derive(Deserialize)]
struct InstalledLibrary {
    name: String,
    source_dir: Option<PathBuf>,
    #[serde(default)]
    version: String,
    #[serde(default)]
    provides_includes: Vec<String>,
}

fn release_priority(release: &Release) -> (bool, Option<semver::Version>, &str) {
    let version = semver::Version::parse(&release.version).ok();
    let stable = version
        .as_ref()
        .is_some_and(|version| version.pre.is_empty());
    (stable, version, &release.version)
}

fn matching_releases<'a>(catalogue: &'a Catalogue, header: &str, arch: &str) -> Vec<&'a Release> {
    let Some((stem, _)) = header.rsplit_once('.') else {
        return vec![];
    };
    let mut named = BTreeMap::<&str, &Release>::new();
    for release in &catalogue.libraries {
        if !release
            .architectures
            .iter()
            .any(|value| value == "*" || value.eq_ignore_ascii_case(arch))
        {
            continue;
        }
        let matches = release.includes.iter().any(|include| include == header)
            || (release.includes.is_empty() && release.name == stem);
        if matches {
            let current = named.entry(&release.name).or_insert(release);
            if release_priority(release) > release_priority(current) {
                *current = release;
            }
        }
    }
    if let Some(exact) = named.get(stem) {
        return vec![exact];
    }
    named.into_values().collect()
}

fn find_header(directory: &Path, header: &str) -> Option<PathBuf> {
    fs::read_dir(directory)
        .ok()?
        .filter_map(Result::ok)
        .find_map(|entry| {
            let kind = entry.file_type().ok()?;
            if kind.is_file() && entry.file_name() == header {
                Some(entry.path())
            } else if kind.is_dir() {
                find_header(&entry.path(), header)
            } else {
                None
            }
        })
}

fn install(name: &str, version: &str) -> Result<BuildResult, String> {
    cli_output(
        arduino_cli()
            .args(["lib", "install", "--no-overwrite", "--"])
            .arg(format!("{name}@{version}")),
    )
}

#[derive(Serialize)]
pub struct IncludeFinding {
    header: String,
    status: &'static str,
    detail: String,
    location: Option<PathBuf>,
    candidates: Vec<Library>,
}

fn installed_libraries(fqbn: &str) -> Result<Vec<InstalledEntry>, String> {
    let result =
        cli_output(arduino_cli().args(["lib", "list", "--all", "--fqbn", fqbn, "--json"]))?;
    if !result.success {
        return Err(result.stderr);
    }
    let installed: InstalledList =
        serde_json::from_str(&result.stdout).map_err(|error| error.to_string())?;
    Ok(installed.installed_libraries.unwrap_or_default())
}

fn find_installed<'a>(
    installed: &'a [InstalledEntry],
    header: &str,
) -> Option<&'a InstalledLibrary> {
    installed
        .iter()
        .map(|entry| &entry.library)
        .find(|library| {
            library
                .provides_includes
                .iter()
                .any(|include| include == header)
                || library
                    .source_dir
                    .as_ref()
                    .is_some_and(|path| path.join(header).is_file())
        })
}

fn installed_finding(header: String, library: &InstalledLibrary) -> IncludeFinding {
    IncludeFinding {
        header,
        status: "available",
        detail: format!("{} {} · installiert", library.name, library.version),
        location: library.source_dir.clone(),
        candidates: vec![],
    }
}

fn library_option(index: &Catalogue, selected: &Release, arch: &str) -> Library {
    let mut versions: Vec<_> = index
        .libraries
        .iter()
        .filter(|release| {
            release.name == selected.name
                && release
                    .architectures
                    .iter()
                    .any(|value| value == "*" || value.eq_ignore_ascii_case(arch))
        })
        .collect();
    versions.sort_by(|left, right| release_priority(right).cmp(&release_priority(left)));
    Library {
        name: selected.name.clone(),
        description: selected.sentence.clone(),
        versions: versions
            .into_iter()
            .map(|release| release.version.clone())
            .collect(),
    }
}

#[tauri::command]
pub async fn resolve_sketch_includes(
    path: PathBuf,
    board: String,
    headers: Vec<String>,
    auto_headers: Vec<String>,
) -> Result<Vec<IncludeFinding>, String> {
    let fqbn = crate::profile_fqbn(&board)?;
    tauri::async_runtime::spawn_blocking(move || {
        let folder = crate::sketch_path(&path)?;
        if !path.is_file() {
            return Err("Die Sketch-Datei fehlt.".into());
        }
        let arch = fqbn.split(':').nth(1).ok_or("Ungültiges Boardprofil.")?;
        let _guard = LIBRARY_WRITES.lock().map_err(|error| error.to_string())?;
        let mut installed = installed_libraries(&fqbn)?;
        let index = catalogue();
        let mut findings = Vec::new();
        for header in headers.into_iter().take(32) {
            if header.len() > 128
                || !header.ends_with(".h")
                || !header
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
            {
                continue;
            }

            let direct = folder.join(&header);
            let local = direct
                .is_file()
                .then_some(direct)
                .or_else(|| find_header(&folder.join("src"), &header))
                .or_else(|| find_header(&folder.join("libraries"), &header));
            if let Some(location) = local {
                findings.push(IncludeFinding {
                    header,
                    status: "available",
                    detail: "Datei im Sketch".into(),
                    location: Some(location),
                    candidates: vec![],
                });
                continue;
            }
            if let Some(library) = find_installed(&installed, &header) {
                findings.push(installed_finding(header, library));
                continue;
            }
            if ["Arduino.h", "pins_arduino.h", "pgmspace.h"].contains(&header.as_str()) {
                findings.push(IncludeFinding {
                    header,
                    status: "available",
                    detail: "Arduino-Boardpaket".into(),
                    location: None,
                    candidates: vec![],
                });
                continue;
            }
            let index = match &index {
                Ok(index) => index,
                Err(error) => {
                    findings.push(IncludeFinding {
                        header,
                        status: "missing",
                        detail: error.clone(),
                        location: None,
                        candidates: vec![],
                    });
                    continue;
                }
            };
            let matches = matching_releases(index, &header, arch);
            let mut status = if matches.is_empty() {
                "missing"
            } else {
                "choice"
            };
            let mut detail = match matches.len() {
                0 => "Kein passender Katalogtreffer gefunden.",
                1 => "Verfügbare Version auswählen.",
                _ => "Mehrere Bibliotheken passen. Wähle die gewünschte aus.",
            }
            .to_owned();
            if let [release] = matches.as_slice() {
                if installed
                    .iter()
                    .any(|entry| entry.library.name == release.name)
                {
                    detail =
                        "Eine Version ist installiert, der Header fehlt. Prüfe die Version.".into();
                } else if auto_headers.contains(&header) {
                    let result = install(&release.name, &release.version);
                    match result {
                        Ok(result) if result.success => {
                            installed = installed_libraries(&fqbn)?;
                            if let Some(library) = find_installed(&installed, &header) {
                                findings.push(installed_finding(header, library));
                                continue;
                            }
                            detail =
                                "Installation abgeschlossen, aber der Header wurde nicht gefunden."
                                    .into();
                        }
                        Ok(result) => {
                            let log = if result.stderr.trim().is_empty() {
                                &result.stdout
                            } else {
                                &result.stderr
                            };
                            detail = format!("Installation fehlgeschlagen. {}", log.trim());
                        }
                        Err(error) => detail = format!("Installation fehlgeschlagen. {error}"),
                    }
                    status = "missing";
                }
            }
            let candidates = matches
                .into_iter()
                .map(|entry| library_option(index, entry, arch))
                .collect();
            findings.push(IncludeFinding {
                header,
                status,
                detail,
                location: None,
                candidates,
            });
        }
        Ok(findings)
    })
    .await
    .map_err(|error| error.to_string())?
}
fn catalogue() -> Result<Catalogue, String> {
    let path = crate::arduino::data_dir()?.join("library_index.json");
    let index = File::open(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "Der lokale Bibliothekskatalog fehlt. Klicke auf «Katalog aktualisieren».".into()
        } else {
            describe(error)
        }
    })?;
    serde_json::from_reader(BufReader::new(index)).map_err(|error| error.to_string())
}

fn search(entries: Catalogue, query: &str) -> Vec<Library> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return vec![];
    }
    let matching: BTreeSet<_> = entries
        .libraries
        .iter()
        .filter_map(|entry| {
            let name = entry.name.to_lowercase();
            let text = format!("{name} {}", entry.sentence.to_lowercase());
            query
                .split_whitespace()
                .all(|term| text.contains(term))
                .then_some(name)
        })
        .collect();
    let mut names: Vec<_> = matching.into_iter().collect();
    names.sort_by_key(|name| (name != &query, !name.starts_with(&query)));
    names.truncate(60);
    let mut by_name: BTreeMap<_, Vec<_>> = names
        .iter()
        .map(|name| (name.clone(), Vec::new()))
        .collect();
    for entry in entries.libraries {
        if let Some(releases) = by_name.get_mut(&entry.name.to_lowercase()) {
            releases.push(entry);
        }
    }
    names
        .into_iter()
        .filter_map(|name| {
            let mut releases = by_name.remove(&name)?;
            releases.sort_by_cached_key(|release| {
                let version = semver::Version::parse(&release.version).ok();
                let stable = version
                    .as_ref()
                    .is_some_and(|version| version.pre.is_empty());
                Reverse((stable, version, release.version.clone()))
            });
            let first = releases.first()?;
            let mut seen = BTreeSet::new();
            Some(Library {
                name: first.name.clone(),
                description: first.sentence.clone(),
                versions: releases
                    .into_iter()
                    .filter_map(|release| {
                        seen.insert(release.version.clone())
                            .then_some(release.version)
                    })
                    .collect(),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn search_libraries(query: String) -> Result<Vec<Library>, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(search(catalogue()?, &query)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn update_library_catalogue() -> Result<BuildResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _guard = LIBRARY_WRITES.lock().map_err(|error| error.to_string())?;
        cli_output(arduino_cli().args(["lib", "update-index"]))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn install_catalogue_library(
    name: String,
    version: String,
) -> Result<BuildResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LIBRARY_WRITES.lock().map_err(|error| error.to_string())?;
        if !catalogue()?
            .libraries
            .iter()
            .any(|entry| entry.name == name && entry.version == version)
        {
            return Err("Diese Bibliotheksversion ist im lokalen Katalog nicht vorhanden.".into());
        }
        install(&name, &version)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn combines_versions_and_prioritizes_exact_matches() {
        let entries = serde_json::from_str(
            r#"{"libraries":[
            {"name":"Other JSON","version":"1.0","sentence":"Parse JSON"},
            {"name":"JSON","version":"2.0.0"},
            {"name":"JSON","version":"1.0.0"},
            {"name":"JSON","version":"3.0.0-beta.1"}]}"#,
        )
        .unwrap();
        let found = search(entries, "json");
        assert_eq!(found[0].name, "JSON");
        assert_eq!(found[0].versions, ["2.0.0", "1.0.0", "3.0.0-beta.1"]);
    }

    #[test]
    fn resolves_provider_and_architecture_without_guessing_between_matches() {
        let index: Catalogue = serde_json::from_str(r#"{"libraries":[
            {"name":"Sensor", "version":"1.0.0","architectures":["esp32"]},
            {"name":"Sensor", "version":"2.0.0","architectures":["avr"]},
            {"name":"Different", "version":"1.0.0","architectures":["*"],"providesIncludes":["Sensor.h"]},
            {"name":"Sensing One", "version":"1.0.0","architectures":["esp32"],"providesIncludes":["Shared.h"]},
            {"name":"Sensing Two", "version":"1.0.0","architectures":["esp32"],"providesIncludes":["Shared.h"]},
            {"name":"Fuzzy Sensor", "version":"1.0.0","architectures":["*"]}]}"#).unwrap();
        let esp = matching_releases(&index, "Sensor.h", "esp32");
        assert_eq!(esp.len(), 1);
        assert_eq!(esp[0].name, "Sensor");
        assert_eq!(esp[0].version, "1.0.0");
        assert_eq!(matching_releases(&index, "Shared.h", "esp32").len(), 2);
        assert_eq!(matching_releases(&index, "Sensor.h", "samd").len(), 1);
        assert!(matching_releases(&index, "Unknown.h", "esp32").is_empty());
    }

    #[test]
    #[ignore = "Benötigt einen lokalen Arduino-Bibliotheksindex"]
    fn reads_the_real_catalogue_without_refreshing_it() {
        let index = catalogue().unwrap();
        let candidates = matching_releases(&index, "ArduinoJson.h", "esp32");
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].name, "ArduinoJson");
        let entries = search(index, "ArduinoJson");
        assert_eq!(entries[0].name, "ArduinoJson");
        assert!(entries[0].versions.len() > 1);
    }

    #[test]
    #[ignore = "Benötigt einen isolierten Arduino-Benutzerordner, Internet und den ESP32-Core"]
    fn installs_a_detected_header_and_compiles_it_for_xiao() {
        let user = PathBuf::from(
            std::env::var_os("ARDUINO_DIRECTORIES_USER")
                .expect("Isolierter Arduino-Benutzerordner erforderlich"),
        );
        assert!(
            user.is_dir() && fs::read_dir(&user).unwrap().next().is_none(),
            "Arduino-Benutzerordner muss leer sein"
        );
        let temp = tempfile::tempdir().unwrap();
        let sketch = crate::create_sketch(temp.path().join("IncludeTest.ino")).unwrap();
        let path = PathBuf::from(sketch.path);
        fs::write(&path, "#include <ArduinoJson.h>\nvoid setup() { JsonDocument doc; doc[\"ready\"] = true; }\nvoid loop() {}\n").unwrap();
        fs::write(path.with_file_name("LocalExample.h"), "// project header").unwrap();
        let resolve = |auto_headers| {
            tauri::async_runtime::block_on(resolve_sketch_includes(
                path.clone(),
                "xiao-esp32s3".into(),
                vec![
                    "ArduinoJson.h".into(),
                    "LocalExample.h".into(),
                    "CoreStudioUnknownHeader.h".into(),
                ],
                auto_headers,
            ))
            .unwrap()
        };
        let before = resolve(vec![]);
        assert_eq!(before[0].status, "choice");
        assert!(before[0].candidates[0].versions.len() > 1);
        assert_eq!(before[1].status, "available");
        assert_eq!(before[2].status, "missing");
        let after = resolve(vec!["ArduinoJson.h".into()]);
        assert_eq!(after[0].status, "available", "{}", after[0].detail);
        assert!(after[0].location.as_ref().unwrap().starts_with(&user));
        assert_eq!(resolve(vec![])[0].status, "available");
        let fqbn = crate::profile_fqbn("xiao-esp32s3").unwrap();
        let result = crate::arduino::compile(path, &fqbn, None).unwrap();
        assert!(result.success, "{}", result.stderr);
    }
}
