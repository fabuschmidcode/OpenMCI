// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! The project library: one folder that OpenMCI manages on its own.
//!
//! ```text
//! Projekte/
//!   <Projekt>/
//!     Sketches/<Sketch>/<Sketch>.ino      current state of every sketch
//!     Versionen/<Version>/version.json    note and time
//!     Versionen/<Version>/Sketches/...    all sketches as they were
//!   <Ordner>/<Ordner>/<Projekt>/...       folders group projects, as deep as needed
//!   .Papierkorb/                          removed projects and sketches
//! ```
//!
//! A project is any folder with a `Sketches` folder inside; every other folder is a plain
//! folder. Commands name a project or folder by its path inside the library with `/`
//! between the parts, e.g. `ESP-Projekte/Funk/ESP Now`.

use crate::{copy_project_files, create_sketch, describe, open_sketch, sketch_path, Sketch};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const LIBRARY: &str = "Projekte";
const SKETCHES: &str = "Sketches";
const VERSIONS: &str = "Versionen";
/// The dot keeps it out of the project list: project names must not contain one.
const TRASH: &str = ".Papierkorb";

/// Written into the library once the former storage has been copied over completely.
const MIGRATED: &str = ".uebernommen";

static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Places for the library, best first: a configured folder, the folder the app runs from,
/// the user's documents.
fn root_candidates(
    configured: Option<PathBuf>,
    exe: Option<&Path>,
    documents: Option<PathBuf>,
) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    candidates.extend(configured.filter(|path| path.is_absolute()));
    if let Some(folder) = exe.and_then(Path::parent) {
        // A build run from `<repo>/src-tauri/target/<profile>` must not keep projects in
        // the build folder, which gets wiped. They go next to the sources instead.
        let base = folder
            .parent()
            .filter(|target| target.file_name().is_some_and(|name| name == "target"))
            .and_then(Path::parent)
            .map(|crate_folder| {
                if crate_folder.file_name().is_some_and(|name| name == "src-tauri") {
                    crate_folder.parent().unwrap_or(crate_folder)
                } else {
                    crate_folder
                }
            })
            .unwrap_or(folder);
        candidates.push(base.join(LIBRARY));
    }
    candidates.extend(documents.map(|path| path.join("OpenMCI").join(LIBRARY)));
    candidates
}

/// The library folder. It is created on first use; data from the former storage in the
/// local app data is copied over once. The lock keeps two commands that arrive together
/// from copying at the same time.
fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut known = ROOT.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(path) = known.as_ref() {
        return Ok(path.clone());
    }
    let candidates = root_candidates(
        std::env::var_os("CORE_STUDIO_PROJECTS").map(PathBuf::from),
        std::env::current_exe().ok().as_deref(),
        app.path().document_dir().ok(),
    );
    for candidate in candidates {
        if fs::create_dir_all(&candidate).is_err() {
            continue;
        }
        // An interrupted or failed copy leaves no marker and is completed on the next start.
        let marker = candidate.join(MIGRATED);
        if !marker.exists() {
            if let Ok(data) = app.path().app_local_data_dir() {
                match migrate_legacy(&data.join("Programme"), &candidate) {
                    Ok(()) => drop(fs::write(&marker, "")),
                    Err(error) => eprintln!("Frühere Projekte wurden nicht vollständig übernommen: {error}"),
                }
            }
        }
        *known = Some(candidate.clone());
        return Ok(candidate);
    }
    Err("Der Projektordner konnte nicht angelegt werden.".into())
}

/// Copies projects and single programs of the former layout into the library. Nothing is
/// removed from the old place and existing projects are never overwritten.
fn migrate_legacy(legacy: &Path, root: &Path) -> Result<(), String> {
    let copy = |from: &Path, to: &Path| -> Result<(), String> {
        fs::create_dir_all(to).map_err(describe)?;
        if from.is_dir() {
            copy_project_files(from, to).map_err(describe)?;
        }
        Ok(())
    };
    let keep_meta = |from: &Path, to: &Path| {
        let _ = fs::copy(from.join("version.json"), to.join("version.json"));
    };
    let old_groups = legacy.join("Projektgruppen");
    if let Ok(entries) = fs::read_dir(&old_groups) {
        for entry in entries.filter_map(Result::ok) {
            let Some(group) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if group_name(&group).is_err() || !entry.path().is_dir() || root.join(&group).exists() {
                continue;
            }
            let staging = tempfile::tempdir_in(root).map_err(describe)?;
            copy(&entry.path().join("Ziele"), &staging.path().join(SKETCHES))?;
            let old_versions = legacy.join("Projektversionen").join(&group);
            for version in directories(&old_versions)? {
                let target = staging.path().join(VERSIONS).join(&version);
                copy(&old_versions.join(&version).join("Ziele"), &target.join(SKETCHES))?;
                keep_meta(&old_versions.join(&version), &target);
            }
            fs::rename(staging.path(), root.join(&group)).map_err(describe)?;
        }
    }
    let old_programs = legacy.join("Projekte");
    for program in directories(&old_programs)? {
        let source = old_programs.join(&program);
        if !source.join(format!("{program}.ino")).is_file() || root.join(&program).exists() {
            continue;
        }
        let staging = tempfile::tempdir_in(root).map_err(describe)?;
        copy(&source, &staging.path().join(SKETCHES).join(&program))?;
        let old_versions = legacy.join("Versionen").join(&program);
        for version in directories(&old_versions)? {
            let target = staging.path().join(VERSIONS).join(&version);
            copy(
                &old_versions.join(&version).join(&program),
                &target.join(SKETCHES).join(&program),
            )?;
            keep_meta(&old_versions.join(&version), &target);
        }
        fs::rename(staging.path(), root.join(&program)).map_err(describe)?;
    }
    Ok(())
}

fn name(value: &str) -> Result<&str, String> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("Verwende bis zu 64 Buchstaben, Zahlen oder Unterstriche.".into());
    }
    Ok(value)
}

fn directories(path: &Path) -> Result<Vec<String>, String> {
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        Err(error) => return Err(describe(error)),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(describe)?;
        if entry.file_type().map_err(describe)?.is_dir() {
            if let Some(value) = entry
                .file_name()
                .to_str()
                .filter(|value| name(value).is_ok())
            {
                names.push(value.to_owned());
            }
        }
    }
    names.sort_by_key(|value| value.to_ascii_lowercase());
    Ok(names)
}

fn copy_project(source: &Path, destination: &Path, new_name: &str) -> Result<PathBuf, String> {
    let source_folder = sketch_path(source)?;
    if !source.is_file() {
        return Err("Die Hauptdatei des Sketches fehlt.".into());
    }
    let parent = destination.parent().ok_or("Ungültiger Zielordner.")?;
    fs::create_dir_all(parent).map_err(describe)?;
    if destination.exists() {
        return Err("Dieser Name ist bereits vorhanden.".into());
    }
    let parent = parent.canonicalize().map_err(describe)?;
    if parent.starts_with(source_folder.canonicalize().map_err(describe)?) {
        return Err("Der Zielordner liegt im gewählten Projekt.".into());
    }
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    copy_project_files(source_folder, staging.path()).map_err(describe)?;
    let old_file = source
        .file_name()
        .ok_or("Die Hauptdatei des Sketches fehlt.")?;
    let new_file = format!("{new_name}.ino");
    if old_file != new_file.as_str() {
        let target = staging.path().join(&new_file);
        if target.exists() {
            return Err("Im Sketch gibt es schon eine Datei mit dem neuen Namen.".into());
        }
        fs::rename(staging.path().join(old_file), target).map_err(describe)?;
    }
    fs::rename(staging.path(), destination).map_err(describe)?;
    Ok(destination.join(new_file))
}

#[derive(Serialize)]
pub struct ProjectGroup {
    name: String,
    targets: Vec<ProjectTarget>,
    versions: Vec<String>,
    /// Name of the symbol chosen for the project, if any.
    icon: Option<String>,
    /// Changes whenever the cover picture changes; `None` without a picture.
    cover: Option<String>,
}

/// How a project looks in the library, stored as `projekt.json` in its folder.
const LOOK: &str = "projekt.json";
/// The cover picture lies next to it as `Titelbild.<ending>`.
const COVER: &str = "Titelbild";
const COVER_KINDS: [(&str, &str); 5] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
];
const MAX_COVER: u64 = 4 * 1024 * 1024;

#[derive(Serialize, Deserialize, Default)]
struct Look {
    #[serde(default)]
    icon: String,
}

fn project_path(root: &Path, group: &str) -> Result<PathBuf, String> {
    let project = item_path(root, group)?;
    if !is_project(&project) {
        return Err("Das Projekt wurde nicht gefunden.".into());
    }
    Ok(project)
}

fn cover_file(project: &Path) -> Option<(PathBuf, &'static str)> {
    COVER_KINDS.iter().find_map(|(ending, mime)| {
        let file = project.join(format!("{COVER}.{ending}"));
        file.is_file().then_some((file, *mime))
    })
}

fn set_icon(root: &Path, group: &str, icon: Option<&str>) -> Result<(), String> {
    let file = project_path(root, group)?.join(LOOK);
    match icon {
        Some(icon) => {
            let look = Look {
                icon: name(icon)?.to_owned(),
            };
            let mut contents = serde_json::to_vec_pretty(&look).map_err(|error| error.to_string())?;
            contents.push(b'\n');
            fs::write(file, contents).map_err(describe)
        }
        None => match fs::remove_file(file) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(describe(error)),
            _ => Ok(()),
        },
    }
}

/// Copies a picture into the project as its cover; without `source` the cover is removed.
fn set_cover(root: &Path, group: &str, source: Option<&Path>) -> Result<(), String> {
    let project = project_path(root, group)?;
    let fresh = match source {
        Some(source) => {
            let ending = source
                .extension()
                .and_then(|ending| ending.to_str())
                .map(str::to_ascii_lowercase)
                .filter(|ending| COVER_KINDS.iter().any(|(kind, _)| kind == ending))
                .ok_or("Als Titelbild gehen PNG, JPG, WebP und GIF.")?;
            let size = fs::metadata(source).map_err(describe)?.len();
            if size > MAX_COVER {
                return Err("Das Bild ist grösser als 4 MB. Wähle ein kleineres.".into());
            }
            // The old picture is only removed once the new one is copied completely.
            let staged = project.join(format!("{COVER}.neu"));
            fs::copy(source, &staged).map_err(describe)?;
            Some((staged, project.join(format!("{COVER}.{ending}"))))
        }
        None => None,
    };
    while let Some((old, _)) = cover_file(&project) {
        fs::remove_file(old).map_err(describe)?;
    }
    match fresh {
        Some((staged, target)) => fs::rename(staged, target).map_err(describe),
        None => Ok(()),
    }
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let block = chunk
            .iter()
            .enumerate()
            .fold(0u32, |block, (index, byte)| block | u32::from(*byte) << (16 - 8 * index));
        for position in 0..4 {
            text.push(if position <= chunk.len() {
                char::from(LETTERS[(block >> (18 - 6 * position) & 63) as usize])
            } else {
                '='
            });
        }
    }
    text
}

/// The cover picture as a `data:` address the interface can show directly.
fn cover_data(root: &Path, group: &str) -> Result<Option<String>, String> {
    let Some((file, mime)) = cover_file(&project_path(root, group)?) else {
        return Ok(None);
    };
    let bytes = fs::read(file).map_err(describe)?;
    Ok(Some(format!("data:{mime};base64,{}", base64(&bytes))))
}

#[derive(Serialize)]
struct ProjectTarget {
    name: String,
    path: PathBuf,
    board: Option<String>,
    device: Option<String>,
}

fn group_name(value: &str) -> Result<&str, String> {
    let value = value.trim();
    if value.is_empty()
        || value.chars().count() > 64
        || !value
            .chars()
            .all(|ch| ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '_'))
    {
        return Err("Verwende für Projekte und Ordner Buchstaben, Zahlen, Leerzeichen, Bindestriche oder Unterstriche.".into());
    }
    // These two names mark a project, so nothing else may carry them.
    if value.eq_ignore_ascii_case(SKETCHES) || value.eq_ignore_ascii_case(VERSIONS) {
        return Err(format!("«{value}» ist als Name reserviert."));
    }
    Ok(value)
}

/// Folders below this depth are not listed.
const MAX_DEPTH: usize = 8;

/// Folder of a project or library folder named by its path inside the library.
fn item_path(root: &Path, item: &str) -> Result<PathBuf, String> {
    let mut path = root.to_owned();
    for part in item.split('/') {
        path.push(group_name(part)?);
    }
    Ok(path)
}

fn is_project(folder: &Path) -> bool {
    folder.join(SKETCHES).is_dir()
}

/// Projects hold sketches and versions only; folders and projects never go inside one.
fn outside_projects(root: &Path, folder: &Path) -> Result<(), String> {
    let inside = folder
        .ancestors()
        .take_while(|ancestor| *ancestor != root)
        .any(is_project);
    if inside {
        return Err("Ein Projekt kann keine Ordner oder weiteren Projekte enthalten.".into());
    }
    Ok(())
}

#[derive(Default)]
struct Library {
    /// Paths of all plain folders, also empty ones.
    folders: Vec<String>,
    projects: Vec<ProjectGroup>,
}

fn library(root: &Path) -> Result<Library, String> {
    let mut library = Library::default();
    scan(root, "", 0, &mut library)?;
    library.folders.sort_by_key(|folder| folder.to_lowercase());
    library.projects.sort_by_key(|group| group.name.to_lowercase());
    Ok(library)
}

fn scan(folder: &Path, prefix: &str, depth: usize, library: &mut Library) -> Result<(), String> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(describe(error)),
    };
    for entry in entries {
        let entry = entry.map_err(describe)?;
        let path = entry.path();
        let Some(name) = entry
            .file_name()
            .into_string()
            .ok()
            .filter(|name| group_name(name).is_ok() && path.is_dir())
        else {
            continue;
        };
        let item = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        if is_project(&path) {
            library.projects.push(read_project(&path, item)?);
        } else if depth < MAX_DEPTH {
            scan(&path, &item, depth + 1, library)?;
            library.folders.push(item);
        }
    }
    Ok(())
}

fn read_project(project: &Path, name: String) -> Result<ProjectGroup, String> {
    let targets_folder = project.join(SKETCHES);
    let targets = directories(&targets_folder)?
        .into_iter()
        .filter_map(|name| {
            let path = targets_folder.join(&name).join(format!("{name}.ino"));
            let folder = path.parent()?;
            if !path.is_file() {
                return None;
            }
            let settings = crate::read_settings(folder).ok();
            let board = settings
                .as_ref()
                .map(|settings| settings.board.clone())
                .filter(|board| !board.is_empty());
            let device = settings
                .map(|settings| settings.device)
                .filter(|device| !device.is_empty());
            Some(ProjectTarget {
                name,
                path,
                board,
                device,
            })
        })
        .collect();
    let icon = fs::read(project.join(LOOK))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Look>(&bytes).ok())
        .map(|look| look.icon)
        .filter(|icon| !icon.is_empty());
    let cover = cover_file(project).and_then(|(file, _)| {
        let metadata = fs::metadata(&file).ok()?;
        let changed = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        Some(format!("{}-{}", changed.as_millis(), metadata.len()))
    });
    Ok(ProjectGroup {
        name,
        targets,
        versions: directories(&project.join(VERSIONS))?,
        icon,
        cover,
    })
}

#[cfg(test)]
fn groups(root: &Path) -> Result<Vec<ProjectGroup>, String> {
    Ok(library(root)?.projects)
}

fn create_folder(root: &Path, folder: &str) -> Result<(), String> {
    let path = item_path(root, folder)?;
    if path.exists() {
        return Err("Diesen Namen gibt es hier schon.".into());
    }
    outside_projects(root, &path)?;
    fs::create_dir_all(path).map_err(describe)
}

/// Removes a folder that holds nothing any more.
fn remove_folder(root: &Path, folder: &str) -> Result<(), String> {
    let path = item_path(root, folder)?;
    if !path.is_dir() || is_project(&path) {
        return Err("Der Ordner wurde nicht gefunden.".into());
    }
    fs::remove_dir(path)
        .map_err(|_| "Der Ordner ist nicht leer. Verschiebe oder lösche zuerst seinen Inhalt.".into())
}

/// Moves a project or folder into another folder (`""` is the library itself) and returns
/// its new path inside the library.
fn move_item(root: &Path, item: &str, destination: &str) -> Result<String, String> {
    let source = item_path(root, item)?;
    if !source.is_dir() {
        return Err("Der Eintrag wurde nicht gefunden.".into());
    }
    let folder = if destination.is_empty() {
        root.to_owned()
    } else {
        item_path(root, destination)?
    };
    if !folder.is_dir() {
        return Err("Der Zielordner wurde nicht gefunden.".into());
    }
    if folder.starts_with(&source) {
        return Err("Ein Ordner kann nicht in sich selbst verschoben werden.".into());
    }
    let name = source.file_name().ok_or("Ungültiger Eintrag.")?;
    let target = folder.join(name);
    outside_projects(root, &target)?;
    if target.exists() {
        return Err("Im Zielordner gibt es diesen Namen schon.".into());
    }
    fs::rename(&source, &target)
        .map_err(|error| format!("Der Ordner ist gesperrt (Datei offen?): {error}"))?;
    let name = name.to_string_lossy();
    Ok(if destination.is_empty() {
        name.into_owned()
    } else {
        format!("{destination}/{name}")
    })
}

/// Gives a project or folder a new name in the folder it sits in and returns its new path
/// inside the library.
fn rename_item(root: &Path, item: &str, new_name: &str) -> Result<String, String> {
    let source = item_path(root, item)?;
    if !source.is_dir() {
        return Err("Der Eintrag wurde nicht gefunden.".into());
    }
    let new_name = group_name(new_name)?;
    let old_name = source
        .file_name()
        .ok_or("Ungültiger Eintrag.")?
        .to_string_lossy()
        .into_owned();
    let target = source.with_file_name(new_name);
    // Windows finds the entry itself when only upper and lower case change.
    if target.exists() && old_name.to_lowercase() != new_name.to_lowercase() {
        return Err("Diesen Namen gibt es hier schon.".into());
    }
    if old_name != new_name {
        fs::rename(&source, &target)
            .map_err(|error| format!("Der Ordner ist gesperrt (Datei offen?): {error}"))?;
    }
    Ok(match item.rsplit_once('/') {
        Some((parent, _)) => format!("{parent}/{new_name}"),
        None => new_name.to_owned(),
    })
}

/// Copies a project or folder with everything inside next to itself as "<Name> Kopie" and
/// returns the path of the copy inside the library.
fn copy_item(root: &Path, item: &str) -> Result<String, String> {
    let source = item_path(root, item)?;
    if !source.is_dir() {
        return Err("Der Eintrag wurde nicht gefunden.".into());
    }
    let parent = source.parent().ok_or("Ungültiger Eintrag.")?;
    let name = source
        .file_name()
        .ok_or("Ungültiger Eintrag.")?
        .to_string_lossy()
        .into_owned();
    // Long names are shortened so the copy keeps to the 64 characters a name may have.
    let copy_name = (1..1000)
        .map(|number| {
            let suffix = if number == 1 {
                " Kopie".to_owned()
            } else {
                format!(" Kopie {number}")
            };
            let kept: String = name.chars().take(64 - suffix.chars().count()).collect();
            format!("{}{suffix}", kept.trim_end())
        })
        .find(|candidate| !parent.join(candidate).exists())
        .ok_or("Es gibt schon zu viele Kopien mit diesem Namen.")?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    copy_project_files(&source, staging.path()).map_err(describe)?;
    fs::rename(staging.path(), parent.join(&copy_name)).map_err(describe)?;
    Ok(match item.rsplit_once('/') {
        Some((folder, _)) => format!("{folder}/{copy_name}"),
        None => copy_name,
    })
}

fn create_group(root: &Path, group: &str) -> Result<PathBuf, String> {
    let path = item_path(root, group)?;
    if path.exists() {
        return Err("Diesen Namen gibt es hier schon.".into());
    }
    outside_projects(root, &path)?;
    let parent = path.parent().ok_or("Ungültiger Ordner.")?;
    fs::create_dir_all(parent).map_err(describe)?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    fs::create_dir(staging.path().join(SKETCHES)).map_err(describe)?;
    fs::rename(staging.path(), &path).map_err(describe)?;
    Ok(path)
}

/// Adds a sketch to a project: a fresh one or a copy of `source`. With `create` the project
/// is made first and removed again if the sketch cannot be added.
fn add_target(
    root: &Path,
    group: &str,
    target: &str,
    source: Option<PathBuf>,
    create: bool,
) -> Result<Sketch, String> {
    let target = name(target)?;
    let project = item_path(root, group)?;
    if create {
        create_group(root, group)?;
    }
    let folder = project.join(SKETCHES);
    if !folder.is_dir() {
        return Err("Das Projekt wurde nicht gefunden.".into());
    }
    let added = match source {
        Some(source) => copy_project(&source, &folder.join(target), target).and_then(open_sketch),
        None if folder.join(target).exists() => {
            Err("Diesen Sketch gibt es im Projekt schon.".into())
        }
        None => create_sketch(folder.join(format!("{target}.ino"))),
    };
    if added.is_err() && create {
        let _ = fs::remove_dir(&folder).and_then(|()| fs::remove_dir(&project));
    }
    added
}

/// Moves a project or one of its sketches into the trash folder of the library.
fn discard(root: &Path, group: &str, target: Option<&str>) -> Result<(), String> {
    let project = item_path(root, group)?;
    let group = group.replace('/', " - ");
    let (source, label) = match target {
        Some(target) => {
            let target = name(target)?;
            (project.join(SKETCHES).join(target), format!("{group} - {target}"))
        }
        None => (project, group),
    };
    if !source.is_dir() {
        return Err("Der Eintrag wurde nicht gefunden.".into());
    }
    let trash = root.join(TRASH);
    fs::create_dir_all(&trash).map_err(describe)?;
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|time| time.as_millis())
        .unwrap_or_default();
    fs::rename(&source, trash.join(format!("{millis} {label}")))
        .map_err(|error| format!("Der Ordner ist gesperrt (Datei offen?): {error}"))
}

fn snapshot_targets(source: &Path, destination: &Path) -> Result<(), String> {
    snapshot_targets_with(source, destination, None)
}

fn snapshot_targets_with(
    source: &Path,
    destination: &Path,
    meta: Option<&VersionMeta>,
) -> Result<(), String> {
    if destination.exists() {
        return Err("Dieser Name ist bereits vorhanden.".into());
    }
    let parent = destination.parent().ok_or("Ungültiger Zielordner.")?;
    fs::create_dir_all(parent).map_err(describe)?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    let staged_targets = staging.path().join(SKETCHES);
    fs::create_dir(&staged_targets).map_err(describe)?;
    copy_project_files(&source.join(SKETCHES), &staged_targets).map_err(describe)?;
    if let Some(meta) = meta {
        write_meta(staging.path(), meta)?;
    }
    fs::rename(staging.path(), destination).map_err(describe)
}

/// Note and creation time stored as `version.json` next to the saved files.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct VersionMeta {
    #[serde(default)]
    note: String,
    /// Seconds since 1970 (UTC).
    #[serde(default)]
    created: u64,
}

/// What happened to one sketch between two states. `added` and `removed` count lines of
/// the main file.
#[derive(Serialize, PartialEq, Debug)]
pub struct Change {
    sketch: String,
    /// "new", "changed", "removed" or "same".
    state: &'static str,
    added: usize,
    removed: usize,
}

#[derive(Serialize, PartialEq, Debug)]
pub struct VersionInfo {
    name: String,
    note: String,
    created: u64,
    /// Compared with the version before; everything is new in the first one.
    changes: Vec<Change>,
}

#[derive(Serialize)]
pub struct History {
    /// Newest first.
    versions: Vec<VersionInfo>,
    /// The saved files now, compared with the newest version.
    working: Vec<Change>,
}

/// Lines only in `new` and lines only in `old`.
fn line_stats(old: &str, new: &str) -> (usize, usize) {
    let old: Vec<&str> = old.lines().collect();
    let new: Vec<&str> = new.lines().collect();
    let start = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let (old, new) = (&old[start..], &new[start..]);
    let end = old
        .iter()
        .rev()
        .zip(new.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let (old, new) = (&old[..old.len() - end], &new[..new.len() - end]);
    // Very large rewrites are counted line for line instead of being aligned.
    if old.len().saturating_mul(new.len()) > 4_000_000 {
        return (new.len(), old.len());
    }
    let mut row = vec![0usize; new.len() + 1];
    for left in old {
        let mut diagonal = 0;
        for (index, right) in new.iter().enumerate() {
            let above = row[index + 1];
            row[index + 1] = if left == right {
                diagonal + 1
            } else {
                above.max(row[index])
            };
            diagonal = above;
        }
    }
    let common = row[new.len()];
    (new.len() - common, old.len() - common)
}

fn folder_files(
    folder: &Path,
    prefix: &Path,
    files: &mut BTreeMap<PathBuf, Vec<u8>>,
) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let relative = prefix.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            folder_files(&entry.path(), &relative, files)?;
        } else {
            files.insert(relative, fs::read(entry.path())?);
        }
    }
    Ok(())
}

/// Compares two `Sketches` folders sketch by sketch. Without `old` every sketch is new.
fn compare(old: Option<&Path>, new: &Path) -> Result<Vec<Change>, String> {
    let before: BTreeSet<String> = match old {
        Some(old) => directories(old)?.into_iter().collect(),
        None => BTreeSet::new(),
    };
    let after: BTreeSet<String> = directories(new)?.into_iter().collect();
    let main = |folder: &Path, sketch: &str| {
        fs::read_to_string(folder.join(sketch).join(format!("{sketch}.ino"))).unwrap_or_default()
    };
    let mut changes = Vec::new();
    for sketch in before.union(&after) {
        let old = old.filter(|_| before.contains(sketch));
        let (state, added, removed) = match (old, after.contains(sketch)) {
            (None, _) => ("new", main(new, sketch).lines().count(), 0),
            (Some(old), false) => ("removed", 0, main(old, sketch).lines().count()),
            (Some(old), true) => {
                let (mut was, mut is) = (BTreeMap::new(), BTreeMap::new());
                folder_files(&old.join(sketch), Path::new(""), &mut was).map_err(describe)?;
                folder_files(&new.join(sketch), Path::new(""), &mut is).map_err(describe)?;
                let (added, removed) = line_stats(&main(old, sketch), &main(new, sketch));
                (if was == is { "same" } else { "changed" }, added, removed)
            }
        };
        changes.push(Change {
            sketch: sketch.clone(),
            state,
            added,
            removed,
        });
    }
    Ok(changes)
}

fn history(project: &Path) -> Result<History, String> {
    let folder = project.join(VERSIONS);
    let mut versions = versions_in(&folder)?;
    let stored = |version: &VersionInfo| folder.join(&version.name).join(SKETCHES);
    for index in 0..versions.len() {
        let previous = versions.get(index + 1).map(stored);
        versions[index].changes = compare(previous.as_deref(), &stored(&versions[index]))?;
    }
    let working = compare(
        versions.first().map(stored).as_deref(),
        &project.join(SKETCHES),
    )?;
    Ok(History { versions, working })
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|time| time.as_secs())
        .unwrap_or_default()
}

fn new_meta(note: Option<String>) -> Result<VersionMeta, String> {
    let note = note.unwrap_or_default().trim().to_owned();
    if note.chars().count() > 500 {
        return Err("Die Versionsnotiz darf höchstens 500 Zeichen lang sein.".into());
    }
    Ok(VersionMeta {
        note,
        created: now(),
    })
}

fn write_meta(folder: &Path, meta: &VersionMeta) -> Result<(), String> {
    let mut contents = serde_json::to_vec_pretty(meta).map_err(|error| error.to_string())?;
    contents.push(b'\n');
    fs::write(folder.join("version.json"), contents).map_err(describe)
}

/// Lists versions newest first. Versions saved before notes existed use the folder date.
fn versions_in(folder: &Path) -> Result<Vec<VersionInfo>, String> {
    let mut versions = directories(folder)?
        .into_iter()
        .map(|name| {
            let path = folder.join(&name);
            let meta = fs::read(path.join("version.json"))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<VersionMeta>(&bytes).ok());
            let created = meta
                .as_ref()
                .map(|meta| meta.created)
                .filter(|created| *created > 0)
                .or_else(|| {
                    fs::metadata(&path)
                        .and_then(|metadata| metadata.modified())
                        .ok()
                        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                        .map(|time| time.as_secs())
                })
                .unwrap_or_default();
            VersionInfo {
                name,
                note: meta.map(|meta| meta.note).unwrap_or_default(),
                created,
                changes: Vec::new(),
            }
        })
        .collect::<Vec<_>>();
    versions.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| b.name.cmp(&a.name)));
    Ok(versions)
}

/// Replaces `current` with a freshly filled folder. `fill` writes the new contents
/// into an empty directory. The old folder is only removed after the new one is in
/// place; on any error the old folder stays (or is moved back) unchanged.
fn replace_folder(
    current: &Path,
    fill: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let parent = current.parent().ok_or("Ungültiger Ordner.")?;
    fs::create_dir_all(parent).map_err(describe)?;
    let staging = tempfile::tempdir_in(parent).map_err(describe)?;
    let fresh = staging.path().join("neu");
    fs::create_dir(&fresh).map_err(describe)?;
    fill(&fresh)?;
    let trash = tempfile::tempdir_in(parent).map_err(describe)?;
    let old = trash.path().join("alt");
    let had_old = current.exists();
    if had_old {
        fs::rename(current, &old).map_err(|error| {
            format!("Der aktuelle Stand ist gesperrt (Datei offen?): {error}")
        })?;
    }
    if let Err(error) = fs::rename(&fresh, current) {
        if had_old {
            fs::rename(&old, current).map_err(|restore| {
                format!("Wiederherstellung fehlgeschlagen ({error}); der alte Stand liegt in {}: {restore}", old.display())
            })?;
        }
        return Err(describe(error));
    }
    Ok(())
}

fn save_version(
    root: &Path,
    group: &str,
    version: &str,
    note: Option<String>,
) -> Result<(), String> {
    let project = item_path(root, group)?;
    snapshot_targets_with(
        &project,
        &project.join(VERSIONS).join(name(version)?),
        Some(&new_meta(note)?),
    )
}

fn restore_group(
    root: &Path,
    group: &str,
    version: &str,
    target: Option<&str>,
    backup: &str,
) -> Result<(), String> {
    let project = item_path(root, group)?;
    let version = name(version)?;
    let backup = name(backup)?;
    let stored = project.join(VERSIONS).join(version).join(SKETCHES);
    let (source, current) = match target {
        Some(target) => {
            let target = name(target)?;
            (stored.join(target), project.join(SKETCHES).join(target))
        }
        None => (stored, project.join(SKETCHES)),
    };
    if !source.is_dir() {
        return Err("Diese Version oder dieser Sketch wurde nicht gefunden.".into());
    }
    let what = target.map_or_else(|| version.to_owned(), |target| format!("{target} aus {version}"));
    snapshot_targets_with(
        &project,
        &project.join(VERSIONS).join(backup),
        Some(&new_meta(Some(format!(
            "Automatisch gesichert vor Wiederherstellung von {what}"
        )))?),
    )?;
    replace_folder(&current, |fresh| {
        copy_project_files(&source, fresh).map_err(describe)
    })
}

fn version_file(root: &Path, group: &str, version: &str, target: &str) -> Result<PathBuf, String> {
    let target = name(target)?;
    Ok(item_path(root, group)?
        .join(VERSIONS)
        .join(name(version)?)
        .join(SKETCHES)
        .join(target)
        .join(format!("{target}.ino")))
}

/// Path of the library folder, to show it in the interface.
#[tauri::command]
pub fn library_folder(app: tauri::AppHandle) -> Result<PathBuf, String> {
    root(&app)
}

/// Shows the library or one project in the file explorer.
#[tauri::command]
pub fn reveal_library(app: tauri::AppHandle, group: Option<String>) -> Result<(), String> {
    let mut folder = root(&app)?;
    if let Some(group) = group.filter(|group| !group.is_empty()) {
        folder = item_path(&folder, &group)?;
    }
    if !folder.is_dir() {
        return Err("Der Ordner wurde nicht gefunden.".into());
    }
    let opener = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener)
        .arg(folder)
        .spawn()
        .map(drop)
        .map_err(describe)
}

#[tauri::command]
pub fn project_history(app: tauri::AppHandle, group: String) -> Result<History, String> {
    history(&item_path(&root(&app)?, &group)?)
}

/// Source text of the main file of a sketch in a saved version.
#[tauri::command]
pub fn version_source(
    app: tauri::AppHandle,
    group: String,
    version: String,
    target: String,
) -> Result<String, String> {
    let file = version_file(&root(&app)?, &group, &version, &target)?;
    fs::read_to_string(file).map_err(|_| "Die Hauptdatei dieser Version fehlt.".into())
}

#[tauri::command]
pub async fn restore_group_version(
    app: tauri::AppHandle,
    group: String,
    version: String,
    target: Option<String>,
    backup: String,
) -> Result<(), String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        restore_group(&root, &group, &version, target.as_deref(), &backup)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn list_project_groups(app: tauri::AppHandle) -> Result<Vec<ProjectGroup>, String> {
    Ok(library(&root(&app)?)?.projects)
}

/// Paths of all folders that group projects, also empty ones.
#[tauri::command]
pub fn list_project_folders(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    Ok(library(&root(&app)?)?.folders)
}

#[tauri::command]
pub fn create_project_folder(app: tauri::AppHandle, folder: String) -> Result<(), String> {
    create_folder(&root(&app)?, &folder)
}

#[tauri::command]
pub fn remove_project_folder(app: tauri::AppHandle, folder: String) -> Result<(), String> {
    remove_folder(&root(&app)?, &folder)
}

#[tauri::command]
pub async fn move_library_item(
    app: tauri::AppHandle,
    item: String,
    destination: String,
) -> Result<String, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || move_item(&root, &item, &destination))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn rename_library_item(
    app: tauri::AppHandle,
    item: String,
    name: String,
) -> Result<String, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || rename_item(&root, &item, &name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn set_project_icon(app: tauri::AppHandle, group: String, icon: Option<String>) -> Result<(), String> {
    set_icon(&root(&app)?, &group, icon.as_deref())
}

#[tauri::command]
pub async fn set_project_cover(
    app: tauri::AppHandle,
    group: String,
    source: Option<PathBuf>,
) -> Result<(), String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || set_cover(&root, &group, source.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn project_cover(app: tauri::AppHandle, group: String) -> Result<Option<String>, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || cover_data(&root, &group))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn copy_library_item(app: tauri::AppHandle, item: String) -> Result<String, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || copy_item(&root, &item))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn add_project_target(
    app: tauri::AppHandle,
    group: String,
    target: String,
    source: Option<PathBuf>,
    create: bool,
) -> Result<Sketch, String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || add_target(&root, &group, &target, source, create))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn discard_project_item(
    app: tauri::AppHandle,
    group: String,
    target: Option<String>,
) -> Result<(), String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || discard(&root, &group, target.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_group_version(
    app: tauri::AppHandle,
    group: String,
    version: String,
    note: Option<String>,
) -> Result<(), String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_version(&root, &group, &version, note))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn copy_group_version(
    app: tauri::AppHandle,
    group: String,
    version: String,
    destination: String,
) -> Result<(), String> {
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let source = item_path(&root, &group)?
            .join(VERSIONS)
            .join(name(&version)?);
        let target = item_path(&root, &destination)?;
        outside_projects(&root, &target)?;
        snapshot_targets(&source, &target)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(root: &Path, group: &str, sketches: &[&str]) -> PathBuf {
        for (index, sketch) in sketches.iter().enumerate() {
            add_target(root, group, sketch, None, index == 0).unwrap();
        }
        root.join(group).join(SKETCHES)
    }

    fn write(sketches: &Path, sketch: &str, text: &str) {
        fs::write(sketches.join(sketch).join(format!("{sketch}.ino")), text).unwrap();
    }

    fn read(sketches: &Path, sketch: &str) -> String {
        fs::read_to_string(sketches.join(sketch).join(format!("{sketch}.ino"))).unwrap()
    }

    #[test]
    fn the_library_sits_next_to_the_app_but_never_in_a_build_folder() {
        let installed = root_candidates(
            None,
            Some(Path::new("/apps/OpenMCI/core-studio.exe")),
            Some("/home/docs".into()),
        );
        assert_eq!(
            installed,
            [
                PathBuf::from("/apps/OpenMCI/Projekte"),
                PathBuf::from("/home/docs/OpenMCI/Projekte")
            ]
        );
        let development = root_candidates(
            None,
            Some(Path::new("/repo/src-tauri/target/release/core-studio.exe")),
            None,
        );
        assert_eq!(development, [PathBuf::from("/repo/Projekte")]);
        let chosen = std::env::temp_dir().join("Meine Projekte");
        assert_eq!(root_candidates(Some(chosen.clone()), None, None), [chosen]);
        assert!(root_candidates(Some("relativ".into()), None, None).is_empty());
    }

    #[test]
    fn a_project_holds_several_sketches_and_copies_from_a_version() {
        let root = tempfile::tempdir().unwrap();
        let sketches = project(root.path(), "ESP Now", &["Sender", "Empfaenger", "Debug"]);
        fs::write(
            sketches.join("Sender/core-studio.json"),
            r#"{"version":1,"board":"xiao-esp32s3","pins":{}}"#,
        )
        .unwrap();
        save_version(root.path(), "ESP Now", "V1", None).unwrap();
        assert!(save_version(root.path(), "ESP Now", "V1", None).is_err());
        assert!(save_version(root.path(), "ESP Now", "../Andere", None).is_err());
        write(&sketches, "Sender", "// newer");
        snapshot_targets(
            &root.path().join("ESP Now").join(VERSIONS).join("V1"),
            &root.path().join("Kopie"),
        )
        .unwrap();
        assert_eq!(read(&root.path().join("Kopie").join(SKETCHES), "Sender"), crate::EMPTY_SKETCH);
        let listed = groups(root.path()).unwrap();
        let names: Vec<_> = listed.iter().map(|group| group.name.as_str()).collect();
        assert_eq!(names, ["ESP Now", "Kopie"]);
        assert_eq!(listed[0].targets.len(), 3);
        assert_eq!(listed[0].versions, ["V1"]);
        assert_eq!(listed[1].targets[2].board.as_deref(), Some("xiao-esp32s3"));
        assert!(group_name("../Andere").is_err());
    }

    #[test]
    fn adding_a_sketch_never_overwrites_and_cleans_up_a_failed_new_project() {
        let root = tempfile::tempdir().unwrap();
        project(root.path(), "Fernbedienung", &["Sender"]);
        assert!(add_target(root.path(), "Fernbedienung", "Sender", None, false).is_err());
        assert!(add_target(root.path(), "Fernbedienung", "Debug", None, true).is_err());
        assert!(add_target(root.path(), "Fehlt", "Sender", None, false).is_err());
        assert!(add_target(root.path(), "Neu", "Mit Leerzeichen", None, true).is_err());
        let missing = root.path().join("Nirgends/Nirgends.ino");
        assert!(add_target(root.path(), "Neu", "Sender", Some(missing), true).is_err());
        assert!(!root.path().join("Neu").exists());
        // An existing sketch is imported as a copy under the new name.
        let source = root
            .path()
            .join("Fernbedienung")
            .join(SKETCHES)
            .join("Sender/Sender.ino");
        fs::write(&source, "// import").unwrap();
        let copy = add_target(root.path(), "Neu", "Empfaenger", Some(source), true).unwrap();
        assert_eq!(copy.source, "// import");
        assert!(copy.path.ends_with("Empfaenger.ino"));
    }

    #[test]
    fn the_history_tells_which_sketch_changed_in_which_version() {
        let root = tempfile::tempdir().unwrap();
        let sketches = project(root.path(), "Funk", &["Sender", "Empfaenger"]);
        write(&sketches, "Sender", "a\nb\nc\n");
        write(&sketches, "Empfaenger", "x\n");
        let funk = root.path().join("Funk");
        let folder = funk.join(VERSIONS);
        let meta = |created| VersionMeta {
            note: String::new(),
            created,
        };
        snapshot_targets_with(&funk, &folder.join("V1"), Some(&meta(100))).unwrap();
        write(&sketches, "Sender", "a\nB\nc\nd\n");
        add_target(root.path(), "Funk", "Debug", None, false).unwrap();
        snapshot_targets_with(&funk, &folder.join("V2"), Some(&meta(200))).unwrap();
        discard(root.path(), "Funk", Some("Empfaenger")).unwrap();
        fs::write(sketches.join("Debug/notiz.txt"), "nur eine Nebendatei").unwrap();

        let history = history(&funk).unwrap();
        let states = |changes: &[Change]| {
            changes
                .iter()
                .map(|change| {
                    format!("{} {} +{} -{}", change.sketch, change.state, change.added, change.removed)
                })
                .collect::<Vec<_>>()
        };
        let names: Vec<_> = history.versions.iter().map(|version| version.name.as_str()).collect();
        assert_eq!(names, ["V2", "V1"]);
        assert_eq!(
            states(&history.versions[0].changes),
            [
                format!("Debug new +{} -0", crate::EMPTY_SKETCH.lines().count()),
                "Empfaenger same +0 -0".into(),
                "Sender changed +2 -1".into(),
            ]
        );
        assert_eq!(
            states(&history.versions[1].changes),
            ["Empfaenger new +1 -0", "Sender new +3 -0"]
        );
        assert_eq!(
            states(&history.working),
            ["Debug changed +0 -0", "Empfaenger removed +0 -1", "Sender same +0 -0"]
        );
        assert_eq!(fs::read_dir(root.path().join(TRASH)).unwrap().count(), 1);
    }

    #[test]
    fn folders_group_projects_as_deep_as_needed() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        create_folder(root, "ESP/Funk").unwrap();
        create_folder(root, "Arduino").unwrap();
        assert!(create_folder(root, "Arduino").is_err());
        assert!(create_folder(root, "ESP/Sketches").is_err());
        assert!(create_folder(root, "../Draussen").is_err());
        project(root, "ESP/Funk/ESP Now", &["Sender", "Empfaenger"]);
        project(root, "Lose", &["Blink"]);
        // Nothing goes into a project.
        assert!(create_folder(root, "Lose/Unterordner").is_err());
        assert!(add_target(root, "Lose/Darin", "Blink", None, true).is_err());
        assert!(move_item(root, "Arduino", "Lose").is_err());

        save_version(root, "ESP/Funk/ESP Now", "V1", Some("Basis".into())).unwrap();
        assert_eq!(history(&item_path(root, "ESP/Funk/ESP Now").unwrap()).unwrap().versions.len(), 1);
        let listed = library(root).unwrap();
        assert_eq!(listed.folders, ["Arduino", "ESP", "ESP/Funk"]);
        let names: Vec<_> = listed.projects.iter().map(|group| group.name.as_str()).collect();
        assert_eq!(names, ["ESP/Funk/ESP Now", "Lose"]);
        assert!(listed.projects[0].targets[0].path.starts_with(root.join("ESP/Funk/ESP Now")));

        assert_eq!(move_item(root, "Lose", "Arduino").unwrap(), "Arduino/Lose");
        assert_eq!(move_item(root, "ESP/Funk", "").unwrap(), "Funk");
        assert!(move_item(root, "Funk", "Funk").is_err());
        assert!(move_item(root, "Fehlt", "Arduino").is_err());
        create_folder(root, "Arduino/Funk").unwrap();
        assert!(move_item(root, "Funk", "Arduino").is_err());
        let names: Vec<_> = groups(root).unwrap().into_iter().map(|group| group.name).collect();
        assert_eq!(names, ["Arduino/Lose", "Funk/ESP Now"]);

        // Renaming keeps the place, the sketches and the versions.
        save_version(root, "Arduino/Lose", "V1", None).unwrap();
        assert_eq!(rename_item(root, "Arduino/Lose", "Fest").unwrap(), "Arduino/Fest");
        assert_eq!(rename_item(root, "Arduino/Fest", "Fest").unwrap(), "Arduino/Fest");
        assert!(rename_item(root, "Arduino/Fest", "Funk").is_err());
        assert!(rename_item(root, "Arduino/Fest", "../Raus").is_err());
        assert!(rename_item(root, "Arduino/Fest", "Sketches").is_err());
        assert!(rename_item(root, "Fehlt", "Neu").is_err());
        let renamed = &groups(root).unwrap()[0];
        assert_eq!((renamed.name.as_str(), renamed.versions.len()), ("Arduino/Fest", 1));
        assert!(renamed.targets[0].path.is_file());
        assert_eq!(rename_item(root, "Arduino/Fest", "Lose").unwrap(), "Arduino/Lose");

        // A copy takes sketches and versions along and never overwrites anything.
        assert_eq!(copy_item(root, "Arduino/Lose").unwrap(), "Arduino/Lose Kopie");
        assert_eq!(copy_item(root, "Arduino/Lose").unwrap(), "Arduino/Lose Kopie 2");
        assert_eq!(copy_item(root, "Funk").unwrap(), "Funk Kopie");
        assert!(copy_item(root, "Fehlt").is_err());
        let listed = groups(root).unwrap();
        let copy = listed.iter().find(|group| group.name == "Arduino/Lose Kopie").unwrap();
        assert_eq!((copy.targets.len(), copy.versions.len()), (1, 1));
        assert!(listed.iter().any(|group| group.name == "Funk Kopie/ESP Now"));
        let long = "x".repeat(64);
        create_folder(root, &long).unwrap();
        assert_eq!(copy_item(root, &long).unwrap(), format!("{} Kopie", "x".repeat(58)));
        remove_folder(root, &long).unwrap();
        remove_folder(root, &format!("{} Kopie", "x".repeat(58))).unwrap();
        discard(root, "Arduino/Lose Kopie", None).unwrap();
        discard(root, "Arduino/Lose Kopie 2", None).unwrap();
        discard(root, "Funk Kopie/ESP Now", None).unwrap();
        remove_folder(root, "Funk Kopie").unwrap();

        assert!(remove_folder(root, "Arduino").is_err());
        assert!(remove_folder(root, "Arduino/Lose").is_err());
        remove_folder(root, "ESP").unwrap();
        remove_folder(root, "Arduino/Funk").unwrap();
        discard(root, "Funk/ESP Now", Some("Sender")).unwrap();
        discard(root, "Funk/ESP Now", None).unwrap();
        assert_eq!(library(root).unwrap().folders, ["Arduino", "Funk"]);
    }

    #[test]
    fn a_project_carries_a_symbol_and_a_cover_picture() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        project(root, "Wetter", &["Aussen"]);
        create_folder(root, "Ordner").unwrap();
        let listed = &groups(root).unwrap()[0];
        assert_eq!((listed.icon.as_deref(), listed.cover.as_deref()), (None, None));

        set_icon(root, "Wetter", Some("thermo")).unwrap();
        assert!(set_icon(root, "Wetter", Some("../x")).is_err());
        assert!(set_icon(root, "Ordner", Some("thermo")).is_err());
        assert_eq!(groups(root).unwrap()[0].icon.as_deref(), Some("thermo"));

        let picture = root.join("bild.PNG");
        fs::write(&picture, [1, 2, 3, 4]).unwrap();
        set_cover(root, "Wetter", Some(&picture)).unwrap();
        assert_eq!(cover_data(root, "Wetter").unwrap().as_deref(), Some("data:image/png;base64,AQIDBA=="));
        // A new picture of another kind replaces the old one.
        let photo = root.join("foto.jpg");
        fs::write(&photo, [9]).unwrap();
        set_cover(root, "Wetter", Some(&photo)).unwrap();
        assert_eq!(cover_data(root, "Wetter").unwrap().as_deref(), Some("data:image/jpeg;base64,CQ=="));
        assert!(!root.join("Wetter/Titelbild.png").exists());
        assert!(groups(root).unwrap()[0].cover.is_some());
        // Anything but a picture, or a picture that is too large, leaves the cover alone.
        let text = root.join("notiz.txt");
        fs::write(&text, "x").unwrap();
        assert!(set_cover(root, "Wetter", Some(&text)).is_err());
        let huge = root.join("gross.png");
        fs::File::create(&huge).unwrap().set_len(MAX_COVER + 1).unwrap();
        assert!(set_cover(root, "Wetter", Some(&huge)).is_err());
        assert!(set_cover(root, "Wetter", Some(&root.join("fehlt.png"))).is_err());
        assert!(cover_data(root, "Wetter").unwrap().is_some());
        // The copy of a project looks the same.
        let copy = copy_item(root, "Wetter").unwrap();
        assert_eq!(groups(root).unwrap()[1].icon.as_deref(), Some("thermo"));
        assert!(cover_data(root, &copy).unwrap().is_some());

        set_cover(root, "Wetter", None).unwrap();
        set_icon(root, "Wetter", None).unwrap();
        set_icon(root, "Wetter", None).unwrap();
        let listed = &groups(root).unwrap()[0];
        assert_eq!((listed.icon.as_deref(), listed.cover.as_deref()), (None, None));
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(base64(b"abc"), "YWJj");
    }

    #[test]
    fn line_statistics_count_added_and_removed_lines() {
        assert_eq!(line_stats("a\nb\nc", "a\nb\nc"), (0, 0));
        assert_eq!(line_stats("", "a\nb"), (2, 0));
        assert_eq!(line_stats("a\nb\nc\nd", "a\nc\nx\nd"), (1, 1));
        assert_eq!(line_stats("x\na\nx", "a"), (0, 2));
    }

    #[test]
    fn a_discarded_project_leaves_the_list_but_stays_on_disk() {
        let root = tempfile::tempdir().unwrap();
        project(root.path(), "Alt", &["Blink"]);
        discard(root.path(), "Alt", None).unwrap();
        assert!(groups(root.path()).unwrap().is_empty());
        assert!(discard(root.path(), "Alt", None).is_err());
        let kept = fs::read_dir(root.path().join(TRASH))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert!(kept.join(SKETCHES).join("Blink/Blink.ino").is_file());
    }

    #[test]
    fn projects_of_the_former_storage_are_copied_into_the_library() {
        let base = tempfile::tempdir().unwrap();
        let legacy = base.path().join("Programme");
        let root = base.path().join("Projekte");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(legacy.join("Projektgruppen/ESP Now/Ziele")).unwrap();
        create_sketch(legacy.join("Projektgruppen/ESP Now/Ziele/Sender.ino")).unwrap();
        let old_version = legacy.join("Projektversionen/ESP Now/V1");
        fs::create_dir_all(old_version.join("Ziele/Sender")).unwrap();
        fs::write(old_version.join("Ziele/Sender/Sender.ino"), "// alt").unwrap();
        fs::write(old_version.join("version.json"), r#"{"note":"Basis","created":5}"#).unwrap();
        fs::create_dir_all(legacy.join("Projekte")).unwrap();
        create_sketch(legacy.join("Projekte/Blink.ino")).unwrap();
        fs::create_dir_all(legacy.join("Versionen/Blink/Test/Blink")).unwrap();
        fs::write(legacy.join("Versionen/Blink/Test/Blink/Blink.ino"), "// v").unwrap();

        migrate_legacy(&legacy, &root).unwrap();
        migrate_legacy(&legacy, &root).unwrap();
        let listed = groups(&root).unwrap();
        let names: Vec<_> = listed.iter().map(|group| group.name.as_str()).collect();
        assert_eq!(names, ["Blink", "ESP Now"]);
        assert_eq!(listed[0].versions, ["Test"]);
        let stored = |group, version, sketch| {
            fs::read_to_string(version_file(&root, group, version, sketch).unwrap()).unwrap()
        };
        assert_eq!(stored("Blink", "Test", "Blink"), "// v");
        assert_eq!(stored("ESP Now", "V1", "Sender"), "// alt");
        let versions = versions_in(&root.join("ESP Now").join(VERSIONS)).unwrap();
        assert_eq!((versions[0].note.as_str(), versions[0].created), ("Basis", 5));
        assert!(legacy.join("Projekte/Blink/Blink.ino").is_file());
        migrate_legacy(&base.path().join("Fehlt"), &root).unwrap();
    }

    #[test]
    fn versions_carry_notes_and_list_newest_first() {
        let root = tempfile::tempdir().unwrap();
        let sketches = project(root.path(), "Funk", &["Sender"]);
        write(&sketches, "Sender", "// V1");
        save_version(root.path(), "Funk", "V1", Some("Erste Funktion".into())).unwrap();
        // A version from before notes existed (no version.json) is still listed.
        let folder = root.path().join("Funk").join(VERSIONS);
        fs::create_dir_all(folder.join("Alt").join(SKETCHES)).unwrap();
        let versions = versions_in(&folder).unwrap();
        assert_eq!(versions.len(), 2);
        let v1 = versions.iter().find(|version| version.name == "V1").unwrap();
        assert_eq!(v1.note, "Erste Funktion");
        assert!(v1.created > 0);
        assert!(versions[0].created >= versions[1].created);
        let file = version_file(root.path(), "Funk", "V1", "Sender").unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "// V1");
        assert!(new_meta(Some("x".repeat(501))).is_err());
    }

    #[test]
    fn a_single_sketch_can_be_restored_and_the_current_state_is_backed_up() {
        let root = tempfile::tempdir().unwrap();
        let sketches = project(root.path(), "ESP Now", &["TX", "RX"]);
        for role in ["TX", "RX"] {
            write(&sketches, role, &format!("// {role} alt"));
        }
        save_version(root.path(), "ESP Now", "V1", Some("Basis".into())).unwrap();
        for role in ["TX", "RX"] {
            write(&sketches, role, &format!("// {role} neu"));
        }
        restore_group(root.path(), "ESP Now", "V1", Some("RX"), "auto_1").unwrap();
        assert_eq!(read(&sketches, "RX"), "// RX alt");
        assert_eq!(read(&sketches, "TX"), "// TX neu");
        let folder = root.path().join("ESP Now").join(VERSIONS);
        let versions = versions_in(&folder).unwrap();
        assert!(versions
            .iter()
            .any(|version| version.name == "auto_1" && version.note.contains("RX aus V1")));
        assert_eq!(read(&folder.join("auto_1").join(SKETCHES), "RX"), "// RX neu");
        // The backup name must be new, so nothing is overwritten.
        assert!(restore_group(root.path(), "ESP Now", "V1", None, "auto_1").is_err());
        assert!(restore_group(root.path(), "ESP Now", "Fehlt", None, "auto_3").is_err());
        restore_group(root.path(), "ESP Now", "V1", None, "auto_2").unwrap();
        assert_eq!(read(&sketches, "TX"), "// TX alt");
    }

    #[test]
    fn a_failed_restore_keeps_the_current_folder() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("Projekte/Sender");
        fs::create_dir_all(&current).unwrap();
        fs::write(current.join("Sender.ino"), "// bleibt").unwrap();
        let result = replace_folder(&current, |fresh| {
            fs::write(fresh.join("halb.ino"), "// halb").unwrap();
            Err("Kopierfehler".into())
        });
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(current.join("Sender.ino")).unwrap(), "// bleibt");
        assert!(!current.join("halb.ino").exists());
        assert_eq!(fs::read_dir(root.path().join("Projekte")).unwrap().count(), 1);
    }
}
