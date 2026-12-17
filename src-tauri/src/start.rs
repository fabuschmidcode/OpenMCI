// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Opens a folder or sketch file given on the command line: `core-studio.exe "S:\Projekte\Blink"`.
//! A second start hands its argument to the running window (single-instance plugin), which then
//! takes it with [`take_start_path`]. Nothing is compiled or flashed.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Path from the command line that the window has not opened yet.
#[derive(Default)]
pub struct StartPath(Mutex<Option<PathBuf>>);

impl StartPath {
    pub fn new(path: Option<PathBuf>) -> Self {
        Self(Mutex::new(path))
    }

    /// Replaces a path the window has not taken yet: the last start wins.
    pub fn set(&self, path: PathBuf) {
        if let Ok(mut slot) = self.0.lock() {
            *slot = Some(path);
        }
    }

    fn take(&self) -> Option<PathBuf> {
        self.0.lock().ok()?.take()
    }
}

/// The first argument after the program name that is not a switch, made absolute against `cwd`.
pub fn requested<I, S>(args: I, cwd: &Path) -> Option<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    let arg = args.into_iter().skip(1).map(Into::into).find(|arg: &OsString| {
        let text = arg.to_string_lossy();
        !text.trim().is_empty() && !text.starts_with("--")
    })?;
    // `"S:\Blink\"` reaches the program as `S:\Blink"`: Windows reads `\"` as a quote.
    let text = arg.to_string_lossy();
    let cleaned = text.trim().trim_matches('"');
    let path = if cleaned.len() == text.len() { PathBuf::from(arg) } else { PathBuf::from(cleaned) };
    std::path::absolute(cwd.join(path)).ok()
}

/// File the editor opens for `path`: the file itself, or the sketch or ESP-IDF source of a folder.
pub fn resolve(path: &Path) -> Result<PathBuf, String> {
    let shown = path.display();
    if path.is_file() {
        return Ok(path.to_path_buf());
    }
    if !path.is_dir() {
        return Err(format!("«{shown}» gibt es nicht. Prüfe den Pfad."));
    }
    if let Some(name) = path.file_name() {
        let mut sketch = OsString::from(name);
        sketch.push(".ino");
        let sketch = path.join(sketch);
        if sketch.is_file() {
            return Ok(sketch);
        }
    }
    let main = path.join("main");
    if path.join("CMakeLists.txt").is_file() && main.is_dir() {
        if let Some(source) = idf_source(&main) {
            return Ok(source);
        }
    }
    if path.join("platformio.ini").is_file() {
        return Err(format!("«{shown}» ist ein PlatformIO-Projekt. Das kann OpenMCI noch nicht öffnen."));
    }
    Err(format!(
        "Im Ordner «{shown}» fand OpenMCI keinen Sketch. Erwartet wird ein Arduino-Sketch, \
         der wie sein Ordner heisst (Blink/Blink.ino), oder ein ESP-IDF-Projekt (CMakeLists.txt und Ordner main)."
    ))
}

/// `main/main.c`, `main/main.cpp` or else the first C or C++ source in `main`.
fn idf_source(main: &Path) -> Option<PathBuf> {
    ["main.c", "main.cpp"].iter().map(|name| main.join(name)).find(|path| path.is_file()).or_else(|| {
        let mut sources: Vec<PathBuf> = fs::read_dir(main)
            .ok()?
            .filter_map(|entry| Some(entry.ok()?.path()))
            .filter(|path| {
                path.is_file() && matches!(path.extension().and_then(|ext| ext.to_str()), Some("c" | "cpp"))
            })
            .collect();
        sources.sort();
        sources.into_iter().next()
    })
}

/// Path from the command line, once; `None` when there is none or it was taken already.
#[tauri::command]
pub fn take_start_path(state: tauri::State<'_, std::sync::Arc<StartPath>>) -> Result<Option<String>, String> {
    state
        .take()
        .map(|path| resolve(&path).map(|file| file.to_string_lossy().into_owned()))
        .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn reads_the_first_path_after_the_program() {
        let cwd = Path::new(r"C:\Arbeit");
        assert_eq!(requested(args(&["core-studio.exe"]), cwd), None);
        assert_eq!(requested(args(&["core-studio.exe", "--mcp"]), cwd), None);
        assert_eq!(requested(args(&["core-studio.exe", "  "]), cwd), None);
        assert_eq!(
            requested(args(&["core-studio.exe", r"S:\05 Projekte\Gerät Ä\Blink"]), cwd),
            Some(PathBuf::from(r"S:\05 Projekte\Gerät Ä\Blink"))
        );
        assert_eq!(
            requested(args(&["core-studio.exe", "--flag", r"S:\Blink\Blink.ino"]), cwd),
            Some(PathBuf::from(r"S:\Blink\Blink.ino"))
        );
    }

    #[test]
    fn makes_relative_paths_absolute_and_drops_a_stray_quote() {
        let cwd = Path::new(r"C:\Arbeit");
        assert_eq!(requested(args(&["x", r"Blink"]), cwd), Some(PathBuf::from(r"C:\Arbeit\Blink")));
        assert_eq!(requested(args(&["x", r"..\Blink"]), cwd), Some(PathBuf::from(r"C:\Blink")));
        assert_eq!(
            requested(args(&["x", "S:\\05 Projekte\\Blink\""]), cwd),
            Some(PathBuf::from(r"S:\05 Projekte\Blink"))
        );
    }

    #[test]
    fn opens_the_sketch_of_a_folder() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("05 Mäss Gerät");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("05 Mäss Gerät.ino"), "").unwrap();
        fs::write(folder.join("hilfe.cpp"), "").unwrap();
        assert_eq!(resolve(&folder).unwrap(), folder.join("05 Mäss Gerät.ino"));
        assert_eq!(resolve(&folder.join("hilfe.cpp")).unwrap(), folder.join("hilfe.cpp"));
    }

    #[test]
    fn opens_the_main_source_of_an_idf_project() {
        let temp = tempfile::tempdir().unwrap();
        let main = temp.path().join("main");
        fs::create_dir(&main).unwrap();
        fs::write(temp.path().join("CMakeLists.txt"), "").unwrap();
        fs::write(main.join("zeit.cpp"), "").unwrap();
        fs::write(main.join("app.c"), "").unwrap();
        assert_eq!(resolve(temp.path()).unwrap(), main.join("app.c"));
        fs::write(main.join("main.c"), "").unwrap();
        assert_eq!(resolve(temp.path()).unwrap(), main.join("main.c"));
    }

    #[test]
    fn explains_paths_it_cannot_open() {
        let temp = tempfile::tempdir().unwrap();
        let missing = resolve(&temp.path().join("fehlt")).unwrap_err();
        assert!(missing.contains("gibt es nicht"), "{missing}");
        assert!(resolve(temp.path()).unwrap_err().contains("keinen Sketch"));
        fs::write(temp.path().join("platformio.ini"), "").unwrap();
        assert!(resolve(temp.path()).unwrap_err().contains("PlatformIO"));
    }

    #[test]
    fn hands_out_a_path_once() {
        let state = StartPath::new(Some(PathBuf::from(r"S:\A")));
        state.set(PathBuf::from(r"S:\B"));
        assert_eq!(state.take(), Some(PathBuf::from(r"S:\B")));
        assert_eq!(state.take(), None);
    }
}
