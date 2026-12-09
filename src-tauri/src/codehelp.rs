// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Code help of the editor. Runs clangd for the open program and passes its messages (Language
//! Server Protocol) on to the page, which does the rest. How the program is compiled comes from
//! Arduino CLI or from the last ESP-IDF build.

use crate::{addons, arduino, describe, firmware, hidden_command, idf, sketch_path};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Stdio},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
};
use tauri::Emitter;

const KEPT: usize = 6;
static SESSIONS: AtomicU32 = AtomicU32::new(0);

struct Running {
    session: u32,
    child: Child,
    input: ChildStdin,
}

#[derive(Default)]
pub struct CodeHelp {
    running: Mutex<Option<Running>>,
    /// Session that was asked for last; a slower start before it gives up.
    wanted: AtomicU32,
}

impl CodeHelp {
    pub fn stop(&self) {
        let running = self.running.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
        if let Some(mut running) = running {
            let _ = running.child.kill();
            let _ = running.child.wait();
        }
    }
}

/// One file of a `compile_commands.json`.
#[derive(Clone, Deserialize, Serialize)]
struct Entry {
    directory: String,
    file: String,
    #[serde(default)]
    arguments: Vec<String>,
    /// CMake writes one line instead of the single arguments.
    #[serde(default, skip_serializing)]
    command: String,
}

/// Splits a command line or response file. A backslash only counts before a quote, because
/// Windows paths are full of them.
fn split_options(text: &str) -> Vec<String> {
    let (mut options, mut current, mut quote, mut open) = (Vec::new(), String::new(), None, false);
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '\\' if characters.peek() == Some(&'"') => {
                current.push('"');
                characters.next();
                open = true;
            }
            '"' | '\'' if quote.is_none() => {
                quote = Some(character);
                open = true;
            }
            _ if quote == Some(character) => quote = None,
            _ if quote.is_none() && character.is_whitespace() => {
                if open {
                    options.push(std::mem::take(&mut current));
                }
                open = false;
            }
            _ => {
                current.push(character);
                open = true;
            }
        }
    }
    if open {
        options.push(current);
    }
    options
}

/// Puts the content of response files (`@file`) in their place.
fn expand(arguments: Vec<String>, depth: usize) -> Vec<String> {
    arguments
        .into_iter()
        .flat_map(|argument| match argument.strip_prefix('@') {
            Some(file) if depth < 4 => {
                expand(split_options(&fs::read_to_string(file).unwrap_or_default()), depth + 1)
            }
            _ => vec![argument],
        })
        .collect()
}

/// The options clangd needs to understand a file: without output files, without the file itself
/// and without the options that only GCC knows.
fn options(entry: &Entry) -> Vec<String> {
    let given = if entry.arguments.is_empty() { split_options(&entry.command) } else { entry.arguments.clone() };
    let mut kept = Vec::new();
    let mut all = expand(given, 0).into_iter();
    while let Some(option) = all.next() {
        match option.as_str() {
            "-o" | "-MF" | "-MT" | "-MQ" => {
                all.next();
            }
            "-c" | "-MMD" | "-MD" => {}
            _ if option == entry.file => {}
            _ if option.starts_with("-mmcu=") => kept.push(option),
            _ if option.starts_with("-f") || option.starts_with("-m") => {}
            _ => kept.push(option),
        }
    }
    kept
}

fn extension(file: &Path) -> String {
    file.extension().unwrap_or_default().to_string_lossy().to_ascii_lowercase()
}

/// Entries for the files of a sketch, made from the one of the generated `.ino.cpp`.
fn sketch_entries(database: &[Entry], folder: &Path) -> Result<Vec<Entry>, String> {
    let main = database
        .iter()
        .find(|entry| entry.file.ends_with(".ino.cpp"))
        .ok_or("Arduino CLI hat den Sketch nicht beschrieben.")?;
    let base = options(main);
    let mut entries = Vec::new();
    for file in fs::read_dir(folder).map_err(describe)?.filter_map(Result::ok).map(|entry| entry.path()) {
        let mut arguments = base.clone();
        match extension(&file).as_str() {
            "ino" => arguments.extend(["-x", "c++", "-include", "Arduino.h"].map(str::to_owned)),
            "cpp" | "cc" | "cxx" | "h" | "hpp" => arguments.extend(["-x", "c++"].map(str::to_owned)),
            "c" => {
                arguments.retain(|option| !option.starts_with("-std="));
                arguments.extend(["-x", "c"].map(str::to_owned));
            }
            _ => continue,
        }
        let file = file.to_string_lossy().into_owned();
        arguments.push(file.clone());
        entries.push(Entry { directory: folder.to_string_lossy().into(), file, arguments, command: String::new() });
    }
    Ok(entries)
}

/// Entries of an ESP-IDF project. It is built as a copy, so the paths are turned back.
fn idf_entries(database: &[Entry], copy: &Path, root: &Path) -> Vec<Entry> {
    let slashes = |path: &Path| path.to_string_lossy().replace('\\', "/");
    let (from, to) = (slashes(copy), slashes(root));
    database
        .iter()
        .filter(|entry| entry.file.replace('\\', "/").starts_with(&format!("{from}/")))
        .map(|entry| {
            let file = entry.file.replace('\\', "/").replace(&from, &to);
            let mut arguments: Vec<_> =
                options(entry).into_iter().map(|option| option.replace(&from, &to)).filter(|option| *option != file).collect();
            arguments.push(file.clone());
            Entry { directory: entry.directory.clone(), file, arguments, command: String::new() }
        })
        .collect()
}

fn read_database(file: &Path) -> Result<Vec<Entry>, String> {
    serde_json::from_slice(&fs::read(file).map_err(describe)?).map_err(|error| error.to_string())
}

/// Writes the description clangd reads. Returns its folder and the compiler it names.
fn write_database(work: &Path, entries: &[Entry]) -> Result<(PathBuf, String), String> {
    let compiler = entries
        .first()
        .and_then(|entry| entry.arguments.first())
        .ok_or("Für dieses Programm ist nicht bekannt, wie es kompiliert wird.")?;
    let folder = work.join("clangd");
    fs::create_dir_all(&folder).map_err(describe)?;
    let text = serde_json::to_vec(entries).map_err(|error| error.to_string())?;
    fs::write(folder.join("compile_commands.json"), text).map_err(describe)?;
    Ok((folder, compiler.clone()))
}

/// Asks Arduino CLI how the sketch is compiled. Nothing is compiled for that.
fn describe_sketch(archive: &Path, path: &Path, fqbn: &str) -> Result<(PathBuf, String), String> {
    let folder = sketch_path(path)?;
    let plan = firmware::ArduinoPlan::new(folder, fqbn)?;
    let work = firmware::work_folder(archive, "codehelp", &format!("{}|{}", folder.display(), plan.fqbn));
    let build = work.join("build");
    let database = build.join("compile_commands.json");
    let mut arguments = plan.arguments;
    arguments.push("--only-compilation-database".into());
    let result = arduino::compile_in(&plan.env, path.into(), &plan.fqbn, Some(&build), &arguments, &plan.libraries)?;
    // With an error in the sketch the description of the last time is still good.
    if !result.success && !database.is_file() {
        return Err(result.stderr);
    }
    let found = write_database(&work, &sketch_entries(&read_database(&database)?, folder)?)?;
    let _ = prune(work.parent().unwrap_or(&work));
    Ok(found)
}

fn describe_idf(archive: &Path, path: &Path) -> Result<(PathBuf, String), String> {
    let root = idf::project_root(path).ok_or("Kein ESP-IDF-Projekt.")?;
    let settings = crate::read_settings(&root)?;
    let install = idf::select_install(&settings.idf_version, &idf::idf_installs())?;
    let work = firmware::idf_work_folder(archive, &root, &settings.idf_chip, &install.path);
    let database = work.join("build/compile_commands.json");
    if !database.is_file() {
        return Err("Die Schreibhilfe ist bereit, sobald das Projekt einmal kompiliert wurde.".into());
    }
    let copy = work.join(root.file_name().ok_or("Ungültiger Projektordner.")?);
    write_database(&work, &idf_entries(&read_database(&database)?, &copy, &root))
}

/// Removes the descriptions that were not used for the longest time.
fn prune(work: &Path) -> std::io::Result<()> {
    let mut folders = Vec::new();
    for entry in fs::read_dir(work)? {
        let entry = entry?;
        let used = fs::metadata(entry.path().join("clangd/compile_commands.json")).and_then(|file| file.modified());
        folders.push((used.unwrap_or_else(|_| std::time::SystemTime::now()), entry.path()));
    }
    folders.sort_unstable_by(|left, right| right.cmp(left));
    for (_, folder) in folders.into_iter().skip(KEPT) {
        fs::remove_dir_all(folder)?;
    }
    Ok(())
}

fn clangd_arguments(folder: &Path, compiler: &str) -> Vec<OsString> {
    let mut directory = OsString::from("--compile-commands-dir=");
    directory.push(folder);
    let mut arguments = vec![directory, format!("--query-driver={compiler}*").into()];
    // Settings inside a project are not read: they could name programs to start.
    for option in ["--enable-config=false", "--background-index=false", "--header-insertion=never", "--limit-results=60", "--fallback-style=Chromium", "--pch-storage=memory", "--log=error", "-j=2"] {
        arguments.push(option.into());
    }
    arguments
}

/// Reads one message: header lines, an empty line and as many bytes as the header says.
fn read_message(input: &mut impl BufRead) -> Option<String> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if input.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("Content-Length") {
                length = value.trim().parse::<usize>().ok();
            }
        }
    }
    let length = length.filter(|length| *length < 64 << 20)?;
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).ok()?;
    String::from_utf8(bytes).ok()
}

#[derive(Clone, Serialize)]
struct Message {
    session: u32,
    /// JSON text, or nothing once clangd has ended.
    text: Option<String>,
}

fn start(help: &CodeHelp, folder: &Path, compiler: &str, session: u32, emit: impl Fn(Message) + Send + 'static) -> Result<(), String> {
    let program = addons::program(&addons::CLANGD).ok_or("Die Schreibhilfe ist noch nicht installiert.")?;
    let mut running = help.running.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if help.wanted.load(Ordering::Relaxed) != session {
        return Err("Inzwischen ist ein anderes Programm offen.".into());
    }
    if let Some(mut old) = running.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }
    let mut child = hidden_command(program.into())
        .args(clangd_arguments(folder, compiler))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(describe)?;
    let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        return Err("Die Schreibhilfe konnte nicht gestartet werden.".into());
    };
    *running = Some(Running { session, child, input });
    std::thread::spawn(move || {
        let mut output = BufReader::new(output);
        while let Some(text) = read_message(&mut output) {
            emit(Message { session, text: Some(text) });
        }
        emit(Message { session, text: None });
    });
    Ok(())
}

fn send(help: &CodeHelp, session: u32, message: &str) -> Result<(), String> {
    let mut running = help.running.lock().map_err(|error| error.to_string())?;
    let running = running.as_mut().filter(|running| running.session == session).ok_or("Die Schreibhilfe läuft nicht mehr.")?;
    write!(running.input, "Content-Length: {}\r\n\r\n{message}", message.len())
        .and_then(|()| running.input.flush())
        .map_err(describe)
}

/// Prepares and starts the code help for a program. `board` is missing for ESP-IDF.
#[tauri::command]
pub async fn start_code_help(
    app: tauri::AppHandle,
    path: PathBuf,
    board: Option<String>,
    help: tauri::State<'_, Arc<CodeHelp>>,
) -> Result<u32, String> {
    let help = help.inner().clone();
    let archive = firmware::archive_root(&app)?;
    let session = SESSIONS.fetch_add(1, Ordering::Relaxed) + 1;
    help.wanted.store(session, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let (folder, compiler) = match board {
            Some(board) => describe_sketch(&archive, &path, &crate::profile_fqbn(&board)?)?,
            None => describe_idf(&archive, &path)?,
        };
        start(&help, &folder, &compiler, session, move |message| {
            let _ = app.emit("code-help", message);
        })?;
        Ok(session)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn send_code_help(session: u32, message: String, help: tauri::State<'_, Arc<CodeHelp>>) -> Result<(), String> {
    let help = help.inner().clone();
    tauri::async_runtime::spawn_blocking(move || send(&help, session, &message)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn stop_code_help(help: tauri::State<'_, Arc<CodeHelp>>) -> Result<(), String> {
    let help = help.inner().clone();
    help.wanted.store(0, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || help.stop()).await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_options_with_quotes_and_windows_paths() {
        assert_eq!(
            split_options(r#"C:\Programme\g++.exe -DA=\"x\" "-IC:/mit Platz"  -DB='a b' "#),
            [r"C:\Programme\g++.exe", r#"-DA="x""#, "-IC:/mit Platz", "-DB=a b"]
        );
        assert!(split_options(" \n\t").is_empty());
        assert_eq!(split_options(r#""""#), [""]);
    }

    #[test]
    fn keeps_only_what_clangd_understands() {
        let temp = tempfile::tempdir().unwrap();
        let flags = temp.path().join("flags");
        fs::write(&flags, "-mlongcalls -std=gnu++2b\n-fno-rtti -mmcu=atmega328p").unwrap();
        let arguments = ["g++", "-MMD", "-c", &format!("@{}", flags.display()), "@gibt-es-nicht", "-IA", "a.cpp", "-o", "a.o", "-MF", "a.d"];
        let entry = Entry {
            directory: ".".into(),
            file: "a.cpp".into(),
            arguments: arguments.map(str::to_owned).to_vec(),
            command: String::new(),
        };
        assert_eq!(options(&entry), ["g++", "-std=gnu++2b", "-mmcu=atmega328p", "-IA"]);
    }

    #[test]
    fn describes_all_files_of_a_sketch() {
        let folder = tempfile::tempdir().unwrap();
        for file in ["A.ino", "b.h", "c.c", "notiz.txt"] {
            fs::write(folder.path().join(file), "").unwrap();
        }
        let database: Vec<Entry> = serde_json::from_str(
            r#"[{"directory":"d","file":"core.c","arguments":["gcc","core.c"]},
                {"directory":"d","file":"x/A.ino.cpp","arguments":["g++","-std=gnu++2b","-IA","x/A.ino.cpp"]}]"#,
        )
        .unwrap();
        let mut entries = sketch_entries(&database, folder.path()).unwrap();
        entries.sort_by(|left, right| left.file.cmp(&right.file));
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].arguments[..7], ["g++", "-std=gnu++2b", "-IA", "-x", "c++", "-include", "Arduino.h"]);
        assert_eq!(entries[1].arguments[..5], ["g++", "-std=gnu++2b", "-IA", "-x", "c++"]);
        assert_eq!(entries[2].arguments[..4], ["g++", "-IA", "-x", "c"]);
        assert!(sketch_entries(&database[..1], folder.path()).is_err());
        assert!(write_database(folder.path(), &[]).is_err());
    }

    #[test]
    fn turns_the_paths_of_the_idf_copy_back() {
        let database: Vec<Entry> = serde_json::from_str(
            r#"[{"directory":"C:/w/build","file":"C:\\w\\blink\\main\\main.c","command":"C:\\tools\\gcc.exe -IC:/w/blink/main -o x.obj -c C:\\w\\blink\\main\\main.c"},
                {"directory":"C:/w/build","file":"C:\\idf\\a.c","command":"gcc -c C:\\idf\\a.c"}]"#,
        )
        .unwrap();
        let entries = idf_entries(&database, Path::new(r"C:\w\blink"), Path::new(r"D:\Mein Projekt\blink"));
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].file, "D:/Mein Projekt/blink/main/main.c");
        assert_eq!(entries[0].arguments, [r"C:\tools\gcc.exe", "-ID:/Mein Projekt/blink/main", "D:/Mein Projekt/blink/main/main.c"]);
    }

    #[test]
    fn reads_messages_one_after_the_other() {
        let mut input = std::io::Cursor::new("Content-Length: 8\r\n\r\n{\"ä\":1}Content-Type: x\r\ncontent-length: 2\r\n\r\n{}".as_bytes());
        assert_eq!(read_message(&mut input).unwrap(), "{\"ä\":1}");
        assert_eq!(read_message(&mut input).unwrap(), "{}");
        assert!(read_message(&mut input).is_none());
        assert!(read_message(&mut std::io::Cursor::new(b"Falsch: 1\r\n\r\n{}".as_slice())).is_none());
    }

    /// Asks clangd about real sketches: `cargo test -- --ignored real_code_help`.
    #[test]
    #[ignore]
    fn real_code_help_knows_the_boards() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("Mit Platz").join("HelpTest");
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("HelpTest.ino");
        let source = "#include \"extra.h\"\nvoid setup() { pinMode(5, OUTPUT); Serial.begin(BAUD); }\nvoid loop() { gibtEsNicht(); }\n";
        fs::write(&path, source).unwrap();
        fs::write(folder.join("extra.h"), "#define BAUD 115200\n").unwrap();
        let archive = temp.path().join("Firmware-Builds");
        for board in ["esp32:esp32:XIAO_ESP32S3", "esp32:esp32:XIAO_ESP32C3", "arduino:avr:uno"] {
            let (database, compiler) = describe_sketch(&archive, &path, board).unwrap();
            let help = CodeHelp::default();
            help.wanted.store(7, Ordering::Relaxed);
            let (sender, messages) = std::sync::mpsc::channel();
            start(&help, &database, &compiler, 7, move |message| drop(sender.send(message))).unwrap();
            let uri = format!("file:///{}", path.to_string_lossy().replace('\\', "/").replace(' ', "%20"));
            for message in [
                serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"processId": null, "rootUri": null, "capabilities": {}}}),
                serde_json::json!({"jsonrpc": "2.0", "method": "initialized", "params": {}}),
                serde_json::json!({"jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {"textDocument": {"uri": uri, "languageId": "cpp", "version": 1, "text": source}}}),
            ] {
                send(&help, 7, &message.to_string()).unwrap();
            }
            let errors = loop {
                let text = messages.recv_timeout(std::time::Duration::from_secs(60)).unwrap().text.expect("clangd ist beendet");
                let message: serde_json::Value = serde_json::from_str(&text).unwrap();
                if message["method"] == "textDocument/publishDiagnostics" {
                    break message["params"]["diagnostics"].as_array().unwrap().clone();
                }
            };
            let found: Vec<_> = errors.iter().map(|error| error["message"].as_str().unwrap_or_default()).collect();
            assert_eq!(found.len(), 1, "{board}: {found:?}");
            assert!(found[0].contains("gibtEsNicht"), "{board}: {found:?}");
            assert!(send(&help, 8, "{}").is_err());
            help.stop();
        }
    }
}
