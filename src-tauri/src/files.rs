// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! All source files of one sketch or ESP-IDF project: listing, adding, searching, and the
//! headers OpenMCI generates next to the user's own code.

use crate::{describe, editable_project, main_sketch, write_atomic, Framework};
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};

const SOURCES: [&str; 5] = ["ino", "h", "hpp", "c", "cpp"];
/// Folders with foreign or generated code; they stay out of the list and the search.
const SKIPPED: [&str; 3] = ["build", "libraries", "managed_components"];
const MAX_FILES: usize = 500;
const MAX_HITS: usize = 500;
/// A longer file is certainly not written by hand.
const MAX_SEARCHED_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct SourceFile {
    /// Path inside the project with `/` between the parts.
    name: String,
    path: PathBuf,
    /// The main sketch; every other file is optional.
    main: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    file: String,
    path: PathBuf,
    line: usize,
    column: usize,
    text: String,
}

fn is_source(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| SOURCES.contains(&extension.to_ascii_lowercase().as_str()))
}

fn collect(folder: &Path, prefix: &str, depth: usize, files: &mut Vec<(String, PathBuf)>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let kind = entry.file_type()?;
        if kind.is_dir() {
            if depth > 0 && !name.starts_with('.') && !SKIPPED.contains(&name.as_str()) {
                collect(&entry.path(), &format!("{prefix}{name}/"), depth - 1, files)?;
            }
        } else if kind.is_file() && is_source(&entry.path()) && files.len() < MAX_FILES {
            files.push((format!("{prefix}{name}"), entry.path()));
        }
    }
    Ok(())
}

fn source_files(path: &Path) -> Result<Vec<SourceFile>, String> {
    let (folder, framework) = editable_project(path)?;
    let mut files = Vec::new();
    collect(&folder, "", 4, &mut files).map_err(describe)?;
    let main = match framework {
        Framework::Arduino => main_sketch(path),
        Framework::EspIdf => None,
    };
    let mut files: Vec<SourceFile> = files
        .into_iter()
        .map(|(name, path)| SourceFile { name, main: main.as_ref() == Some(&path), path })
        .collect();
    files.sort_by(|left, right| right.main.cmp(&left.main).then_with(|| left.name.cmp(&right.name)));
    Ok(files)
}

#[tauri::command]
pub fn list_sketch_files(path: PathBuf) -> Result<Vec<SourceFile>, String> {
    source_files(&path)
}

/// Adds an empty source file next to the main sketch, or in `main` of an ESP-IDF project.
fn create(path: &Path, name: &str) -> Result<PathBuf, String> {
    let (mut folder, framework) = editable_project(path)?;
    let name = name.trim();
    let valid = name.rsplit_once('.').is_some_and(|(stem, extension)| {
        SOURCES.contains(&extension)
            && !stem.is_empty()
            && stem.len() <= 60
            && stem.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    });
    if !valid {
        return Err("Der Dateiname braucht Buchstaben, Zahlen oder Unterstriche und die Endung .h, .hpp, .c, .cpp oder .ino.".into());
    }
    if framework == Framework::EspIdf {
        if name.ends_with(".ino") {
            return Err("Ein ESP-IDF-Projekt kennt keine .ino-Dateien.".into());
        }
        folder.push("main");
    }
    let file = folder.join(name);
    let start = if name.ends_with(".h") || name.ends_with(".hpp") { "#pragma once\n" } else { "" };
    let mut created = File::options().write(true).create_new(true).open(&file).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists {
            format!("«{name}» gibt es schon.")
        } else {
            describe(error)
        }
    })?;
    created.write_all(start.as_bytes()).map_err(describe)?;
    Ok(file)
}

#[tauri::command]
pub fn create_sketch_file(path: PathBuf, name: String) -> Result<crate::Sketch, String> {
    crate::open_sketch(create(&path, &name)?)
}

/// File of one FreeRTOS task. Only these files can be renamed and deleted here.
fn is_block(name: &str) -> bool {
    name.strip_prefix("task_").and_then(|rest| rest.strip_suffix(".ino")).is_some_and(|task| {
        !task.is_empty() && task.len() <= 15 && task.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    })
}

/// Path of a block next to the main sketch `path`.
fn block(path: &Path, name: &str) -> Result<PathBuf, String> {
    let (folder, framework) = editable_project(path)?;
    let file = folder.join(name);
    if framework != Framework::Arduino || !is_block(name) || crate::sketch_path(&file).is_ok() {
        return Err(format!("«{name}» ist kein Block eines Tasks."));
    }
    Ok(file)
}

fn rename_block(path: &Path, from: &str, to: &str) -> Result<PathBuf, String> {
    let (old, new) = (block(path, from)?, block(path, to)?);
    // Windows keeps a file when only upper and lower case change; every other existing file stays untouched.
    if new.exists() && !from.eq_ignore_ascii_case(to) {
        return Err(format!("«{to}» gibt es schon."));
    }
    fs::rename(&old, &new).map_err(describe)?;
    Ok(new)
}

#[tauri::command]
pub fn rename_task_block(path: PathBuf, from: String, to: String) -> Result<crate::Sketch, String> {
    crate::open_sketch(rename_block(&path, &from, &to)?)
}

#[tauri::command]
pub fn delete_task_block(path: PathBuf, name: String) -> Result<(), String> {
    match fs::remove_file(block(&path, &name)?) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(describe(error)),
        _ => Ok(()),
    }
}

/// Finds a text in all source files. Without `exact` upper and lower case do not matter.
fn search(path: &Path, query: &str, exact: bool) -> Result<Vec<Hit>, String> {
    let fold = |text: &str| if exact { text.to_owned() } else { text.to_lowercase() };
    let wanted = fold(query.trim());
    let mut hits = Vec::new();
    if wanted.is_empty() {
        return Ok(hits);
    }
    for file in source_files(path)? {
        if fs::metadata(&file.path).map_or(true, |metadata| metadata.len() > MAX_SEARCHED_BYTES) {
            continue;
        }
        let bytes = fs::read(&file.path).map_err(describe)?;
        for (index, line) in String::from_utf8_lossy(&bytes).lines().enumerate() {
            let folded = fold(line);
            let Some(start) = folded.find(&wanted) else {
                continue;
            };
            hits.push(Hit {
                file: file.name.clone(),
                path: file.path.clone(),
                line: index + 1,
                column: folded[..start].chars().count() + 1,
                text: line.trim().chars().take(200).collect(),
            });
            if hits.len() == MAX_HITS {
                return Ok(hits);
            }
        }
    }
    Ok(hits)
}

#[tauri::command]
pub async fn search_sketch(path: PathBuf, query: String, exact: bool) -> Result<Vec<Hit>, String> {
    tauri::async_runtime::spawn_blocking(move || search(&path, &query, exact))
        .await
        .map_err(|error| error.to_string())?
}

/// First line of every generated header. A file without it belongs to the user.
pub(crate) const GENERATED_MARK: &str = "// Von OpenMCI erzeugt";
/// The same line from before the app was renamed.
const OLD_GENERATED_MARK: &str = "// Von Core Studio erzeugt";
const GENERATED: [&str; 5] =
    ["core_studio_config.h", "core_studio_diag.h", "core_studio_espnow.h", "core_studio_parts.h", "core_studio_ota.h"];

/// Writes a generated header next to the main sketch, or removes it when `content` is empty.
fn write_generated(path: &Path, name: &str, content: &str) -> Result<(), String> {
    let (mut folder, framework) = editable_project(path)?;
    if !GENERATED.contains(&name) {
        return Err(format!("«{name}» ist keine Datei, die OpenMCI erzeugt."));
    }
    if framework == Framework::EspIdf {
        folder.push("main");
    }
    let file = folder.join(name);
    match fs::read_to_string(&file) {
        Ok(existing) if ![GENERATED_MARK, OLD_GENERATED_MARK].iter().any(|mark| existing.starts_with(mark)) => {
            return Err(format!("«{name}» stammt nicht von OpenMCI und wird nicht überschrieben."));
        }
        Ok(existing) if existing == content => return Ok(()),
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(describe(error)),
    }
    if content.is_empty() {
        return match fs::remove_file(&file) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(describe(error)),
            _ => Ok(()),
        };
    }
    if !content.starts_with(GENERATED_MARK) {
        return Err("Der erzeugte Code hat keine OpenMCI-Kennung.".into());
    }
    write_atomic(&file, &folder, content.as_bytes())
}

#[tauri::command]
pub fn write_generated_file(path: PathBuf, name: String, content: String) -> Result<(), String> {
    write_generated(&path, &name, &content)
}

/// Writes an exported text (documentation, CSV) to a path chosen in the save dialog.
#[tauri::command]
pub fn save_text(path: PathBuf, text: String) -> Result<(), String> {
    let allowed = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| ["md", "csv", "json", "svg"].contains(&extension.to_ascii_lowercase().as_str()));
    if !path.is_absolute() || !allowed {
        return Err("Wähle einen vollständigen Pfad mit der Endung .md, .csv, .json oder .svg.".into());
    }
    let folder = path.parent().ok_or("Ungültiger Speicherort.")?;
    write_atomic(&path, folder, text.as_bytes())
}

/// Opens a PowerShell window in a project folder.
#[tauri::command]
pub fn open_terminal(folder: PathBuf) -> Result<(), String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Den Projektordner gibt es nicht.".into());
    }
    let mut command = std::process::Command::new("powershell.exe");
    command.arg("-NoLogo").current_dir(folder);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x10);
    }
    command.spawn().map(|_| ()).map_err(describe)
}

const DOC_FILE: &str = "Dokumentation.md";
/// Everything from this line on belongs to the user and survives every update.
const OWN_NOTES: &str = "<!-- Ab hier gehört die Datei dir. OpenMCI ändert nur den Teil darüber. -->";
/// The same line from before the app was renamed.
const OLD_OWN_NOTES: &str = "<!-- Ab hier gehört die Datei dir. Core Studio ändert nur den Teil darüber. -->";

fn update_doc(folder: &Path, text: &str) -> Result<PathBuf, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Den Projektordner gibt es nicht.".into());
    }
    let path = folder.join(DOC_FILE);
    let notes = match fs::read_to_string(&path) {
        Ok(old) => match [OWN_NOTES, OLD_OWN_NOTES].iter().find_map(|mark| old.find(mark).map(|at| at + mark.len())) {
            Some(start) => old[start..].to_owned(),
            // Not written by OpenMCI: kept as a whole.
            None => format!("\n\n{old}"),
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => "\n\n## Eigene Notizen\n\n".into(),
        Err(error) => return Err(describe(error)),
    };
    write_atomic(&path, folder, format!("{}\n\n{OWN_NOTES}{notes}", text.trim_end()).as_bytes())?;
    Ok(path)
}

/// Writes the generated part of the project documentation; the notes of the user stay.
#[tauri::command]
pub fn update_project_doc(folder: PathBuf, text: String) -> Result<PathBuf, String> {
    update_doc(&folder, &text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documentation_keeps_the_notes_of_the_user() {
        let temp = tempfile::tempdir().unwrap();
        let path = update_doc(temp.path(), "# Eins\n").unwrap();
        let mut text = fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("# Eins\n\n<!-- Ab hier"));
        text.push_str("Meine Notiz\n");
        fs::write(&path, &text).unwrap();
        update_doc(temp.path(), "# Zwei").unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("# Zwei\n") && text.ends_with("Meine Notiz\n") && !text.contains("# Eins"));
        fs::write(&path, format!("# Alt\n\n{OLD_OWN_NOTES}\n\nMeine Notiz\n")).unwrap();
        update_doc(temp.path(), "# Neu").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), format!("# Neu\n\n{OWN_NOTES}\n\nMeine Notiz\n"));
        fs::write(&path, "Von Hand geschrieben").unwrap();
        update_doc(temp.path(), "# Drei").unwrap();
        assert!(fs::read_to_string(&path).unwrap().ends_with("Von Hand geschrieben"));
    }

    fn sketch() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let path = crate::create_sketch(temp.path().join("Sender")).unwrap().path;
        (temp, path.into())
    }

    #[test]
    fn extra_files_belong_to_their_sketch() {
        let (temp, main) = sketch();
        let header = create(&main, "funk.h").unwrap();
        assert_eq!(fs::read_to_string(&header).unwrap(), "#pragma once\n");
        assert!(create(&main, "funk.h").is_err());
        for name in ["funk", "funk.exe", "../funk.h", "a b.h", ".h"] {
            assert!(create(&main, name).is_err(), "{name}");
        }
        let nested = temp.path().join("Sender/src/util");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("calc.cpp"), "int x;\n").unwrap();
        let foreign = temp.path().join("Sender/libraries/Lib");
        fs::create_dir_all(&foreign).unwrap();
        fs::write(foreign.join("Lib.h"), "int x;\n").unwrap();

        let names: Vec<_> = source_files(&header).unwrap().into_iter().map(|file| (file.name, file.main)).collect();
        assert_eq!(names, [("Sender.ino".into(), true), ("funk.h".into(), false), ("src/util/calc.cpp".into(), false)]);
        let opened = crate::open_sketch(nested.join("calc.cpp")).unwrap();
        assert_eq!(PathBuf::from(opened.main), main);
        // A source outside any sketch stays closed.
        fs::write(temp.path().join("lose.h"), "").unwrap();
        assert!(crate::open_sketch(temp.path().join("lose.h")).is_err());
    }

    #[test]
    fn only_task_blocks_are_renamed_and_deleted() {
        let (_temp, main) = sketch();
        let old = create(&main, "task_messen.ino").unwrap();
        fs::write(&old, "void messen() {}
").unwrap();
        create(&main, "task_alarm.ino").unwrap();
        create(&main, "funk.h").unwrap();
        assert!(rename_block(&main, "task_messen.ino", "task_alarm.ino").is_err());
        let new = rename_block(&main, "task_messen.ino", "task_fuehler.ino").unwrap();
        assert_eq!(fs::read_to_string(&new).unwrap(), "void messen() {}
");
        assert!(!old.exists());
        assert_eq!(rename_block(&main, "task_fuehler.ino", "task_Fuehler.ino").unwrap(), main.with_file_name("task_Fuehler.ino"));
        for name in ["Sender.ino", "funk.h", "task_.ino", "../task_x.ino", "task_../x.ino", "task_x.h", "task_abcdefghijklmnop.ino"] {
            assert!(delete_task_block(main.clone(), name.into()).is_err(), "{name}");
            assert!(rename_block(&main, "task_alarm.ino", name).is_err(), "{name}");
        }
        delete_task_block(main.clone(), "task_alarm.ino".into()).unwrap();
        assert!(!main.with_file_name("task_alarm.ino").exists() && main.exists());
        // A sketch may itself be called like a block.
        let temp = tempfile::tempdir().unwrap();
        let main: PathBuf = crate::create_sketch(temp.path().join("task_x")).unwrap().path.into();
        assert!(delete_task_block(main.clone(), "task_x.ino".into()).is_err() && main.exists());
    }

    #[test]
    fn searches_all_files_of_the_sketch() {
        let (_temp, main) = sketch();
        fs::write(&main, "void setup() {}\nint Zähler = 0; // zähler\n").unwrap();
        fs::write(create(&main, "a.h").unwrap(), "extern int Zähler;\n").unwrap();
        let hits = search(&main, "zähler", false).unwrap();
        assert_eq!(hits.iter().map(|hit| (hit.file.as_str(), hit.line, hit.column)).collect::<Vec<_>>(), [("Sender.ino", 2, 5), ("a.h", 1, 12)]);
        assert_eq!(search(&main, "Zähler", true).unwrap().len(), 2);
        assert!(search(&main, "ZÄHLER", true).unwrap().is_empty());
        assert!(search(&main, "  ", false).unwrap().is_empty());
    }

    #[test]
    fn generated_headers_never_replace_a_file_of_the_user() {
        let (_temp, main) = sketch();
        let file = main.with_file_name("core_studio_config.h");
        let code = format!("{GENERATED_MARK}\nint x;\n");
        write_generated(&main, "core_studio_config.h", &code).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), code);
        assert!(write_generated(&main, "core_studio_config.h", "int y;\n").is_err());
        assert!(write_generated(&main, "Sender.ino", &code).is_err());
        write_generated(&main, "core_studio_config.h", "").unwrap();
        assert!(!file.exists());
        fs::write(&file, format!("{OLD_GENERATED_MARK}. Alt\n")).unwrap();
        write_generated(&main, "core_studio_config.h", &code).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), code, "Datei aus der Zeit vor der Umbenennung");
        write_generated(&main, "core_studio_config.h", "").unwrap();
        fs::write(&file, "// meins\n").unwrap();
        assert!(write_generated(&main, "core_studio_config.h", &code).is_err());
        assert!(write_generated(&main, "core_studio_config.h", "").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "// meins\n");
    }
}
