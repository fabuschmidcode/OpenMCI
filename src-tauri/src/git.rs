// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Local version control of a project folder with the installed Git. Only `git_sync` uses the
//! network, and only when the user asks for it.

use crate::{describe, hidden_command, BuildResult};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

const MISSING: &str = "Git ist auf diesem PC nicht installiert.";
/// A diff longer than this is cut off.
const MAX_TEXT: usize = 200_000;

#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    /// Two letters as in `git status --porcelain`.
    state: String,
    path: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Commit {
    id: String,
    /// Seconds since 1970.
    date: u64,
    author: String,
    subject: String,
}

#[derive(Serialize, Default)]
pub struct Overview {
    installed: bool,
    /// The folder itself is a repository; one further up does not count.
    repo: bool,
    branch: String,
    branches: Vec<String>,
    changes: Vec<Change>,
    log: Vec<Commit>,
    remote: String,
    /// Commits not yet pushed and not yet pulled; `None` without a remote branch.
    ahead: Option<usize>,
    behind: Option<usize>,
    /// A merge waits for its conflicts to be solved.
    merging: bool,
}

fn git(folder: &Path, arguments: &[&str]) -> Result<BuildResult, String> {
    let mut command = hidden_command("git".into());
    command
        .current_dir(folder)
        // A copied project must not run programs of its own on this PC.
        .args(["-c", "core.fsmonitor=false", "-c", "core.hooksPath=NUL", "-c", "core.quotePath=false"])
        .arg("--literal-pathspecs")
        .args(arguments)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CEILING_DIRECTORIES", folder.parent().unwrap_or(folder))
        .env("LC_ALL", "C");
    for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] {
        command.env_remove(name);
    }
    let output = command.output().map_err(|error| if error.kind() == io::ErrorKind::NotFound { MISSING.into() } else { describe(error) })?;
    Ok(BuildResult {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into(),
        stderr: String::from_utf8_lossy(&output.stderr).into(),
    })
}

fn run(folder: &Path, arguments: &[&str]) -> Result<String, String> {
    let result = git(folder, arguments)?;
    if result.success {
        return Ok(result.stdout);
    }
    let text = format!("{}\n{}", result.stderr.trim(), result.stdout.trim()).trim().to_owned();
    if text.contains("Please tell me who you are") || text.contains("user.email") || text.contains("empty ident name") {
        return Err("Git kennt deinen Namen noch nicht. Führe im Terminal einmal aus:\ngit config --global user.name \"Dein Name\"\ngit config --global user.email \"du@example.com\"".into());
    }
    Err(text)
}

fn is_repo(folder: &Path) -> bool {
    folder.join(".git").exists()
}

fn repository(folder: &Path) -> Result<&Path, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Den Projektordner gibt es nicht.".into());
    }
    if !is_repo(folder) {
        return Err("Dieses Projekt ist noch nicht unter Git.".into());
    }
    Ok(folder)
}

fn parse_status(text: &str) -> Vec<Change> {
    text.split('\0')
        .filter_map(|entry| Some(Change { state: entry.get(..2)?.to_owned(), path: entry.get(3..)?.to_owned() }))
        .collect()
}

fn parse_log(text: &str) -> Vec<Commit> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.splitn(4, '\x1f');
            Some(Commit {
                id: fields.next()?.to_owned(),
                date: fields.next()?.parse().ok()?,
                author: fields.next()?.to_owned(),
                subject: fields.next()?.to_owned(),
            })
        })
        .collect()
}

fn overview(folder: &Path) -> Result<Overview, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Den Projektordner gibt es nicht.".into());
    }
    match git(folder, &["--version"]) {
        Err(error) if error == MISSING => return Ok(Overview::default()),
        result => result?,
    };
    if !is_repo(folder) {
        return Ok(Overview { installed: true, ..Overview::default() });
    }
    let status = run(folder, &["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"])?;
    // Without any commit there is neither a log nor a branch list.
    let optional = |arguments: &[&str]| git(folder, arguments).map(|result| if result.success { result.stdout.trim().to_owned() } else { String::new() });
    let counts = optional(&["rev-list", "--left-right", "--count", "@{upstream}...HEAD"])?;
    let mut counts = counts.split_whitespace().map(|count| count.parse().ok());
    Ok(Overview {
        installed: true,
        repo: true,
        branch: optional(&["symbolic-ref", "--short", "HEAD"])?,
        branches: optional(&["branch", "--format=%(refname:short)"])?.lines().filter(|name| !name.starts_with('(')).map(str::to_owned).collect(),
        changes: parse_status(&status),
        log: parse_log(&optional(&["log", "-50", "--format=%h%x1f%ct%x1f%an%x1f%s"])?),
        remote: optional(&["remote", "get-url", "origin"])?,
        behind: counts.next().flatten(),
        ahead: counts.next().flatten(),
        merging: folder.join(".git/MERGE_HEAD").exists(),
    })
}

fn init(folder: &Path) -> Result<(), String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Den Projektordner gibt es nicht.".into());
    }
    if is_repo(folder) {
        return Err("Dieses Projekt ist schon unter Git.".into());
    }
    run(folder, &["init", "--initial-branch=main"])?;
    let ignore = folder.join(".gitignore");
    if !ignore.exists() {
        fs::write(ignore, "# Build-Ergebnisse gehören nicht in die Versionsverwaltung\nbuild/\nmanaged_components/\nsdkconfig.old\n").map_err(describe)?;
    }
    Ok(())
}

/// Paths come from the status list, so anything leading out of the project is wrong.
fn check_file(file: &str) -> Result<(), String> {
    let inside = !file.is_empty() && Path::new(file).components().all(|part| matches!(part, std::path::Component::Normal(_)));
    if inside { Ok(()) } else { Err(format!("«{file}» liegt nicht im Projekt.")) }
}

fn diff(folder: &Path, file: &str) -> Result<String, String> {
    let folder = repository(folder)?;
    check_file(file)?;
    let tracked = git(folder, &["ls-files", "--error-unmatch", "--", file])?.success;
    let has_commit = git(folder, &["rev-parse", "--verify", "HEAD"])?.success;
    let mut text = if tracked && has_commit {
        run(folder, &["diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", file])?
    } else {
        let mut bytes = Vec::new();
        fs::File::open(folder.join(file)).map_err(describe)?.take(MAX_TEXT as u64).read_to_end(&mut bytes).map_err(describe)?;
        if bytes.contains(&0) {
            return Ok("Neue Datei (kein Text)".into());
        }
        String::from_utf8_lossy(&bytes).lines().map(|line| format!("+{line}\n")).collect()
    };
    if text.len() > MAX_TEXT {
        let end = (0..=MAX_TEXT).rev().find(|at| text.is_char_boundary(*at)).unwrap_or(0);
        text.truncate(end);
        text.push_str("\n… gekürzt");
    }
    Ok(text)
}

fn commit(folder: &Path, files: &[String], message: &str) -> Result<(), String> {
    let folder = repository(folder)?;
    let message = message.trim();
    if message.is_empty() {
        return Err("Beschreibe kurz, was du geändert hast.".into());
    }
    if files.is_empty() {
        return Err("Wähle mindestens eine Datei.".into());
    }
    for file in files {
        check_file(file)?;
    }
    let merging = folder.join(".git/MERGE_HEAD").exists();
    if merging {
        let open = parse_status(&run(folder, &["status", "--porcelain=v1", "-z", "--no-renames"])?)
            .into_iter()
            .filter(|change| conflicted(&change.state))
            .find(|change| !files.contains(&change.path));
        if let Some(change) = open {
            return Err(format!("«{}» hat noch einen Konflikt. Löse ihn und wähle die Datei aus.", change.path));
        }
        for file in files {
            if fs::read_to_string(folder.join(file)).is_ok_and(|text| text.lines().any(|line| line.starts_with("<<<<<<< ") || line.starts_with(">>>>>>> "))) {
                return Err(format!("In «{file}» stehen noch Konflikt-Markierungen (<<<<<<< und >>>>>>>)."));
            }
        }
    }
    let files: Vec<_> = files.iter().map(String::as_str).collect();
    run(folder, &[&["add", "-A", "--"], files.as_slice()].concat())?;
    // Git cannot commit single files in the middle of a merge.
    let chosen = if merging { Vec::new() } else { [&["--"], files.as_slice()].concat() };
    run(folder, &[&["commit", "--message", message], chosen.as_slice()].concat()).map(|_| ())
}

fn conflicted(state: &str) -> bool {
    state.contains('U') || state == "AA" || state == "DD"
}

fn check_branch(folder: &Path, name: &str) -> Result<(), String> {
    if name.starts_with('-') || !git(folder, &["check-ref-format", "--branch", name])?.success {
        return Err(format!("«{name}» ist kein gültiger Branch-Name."));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum BranchAction {
    Create { name: String },
    Switch { name: String },
    Merge { name: String },
    /// Back to the state before a merge with conflicts.
    Abort,
}

/// Returns a message for the user; a merge with conflicts is not an error.
fn branch(folder: &Path, action: BranchAction) -> Result<String, String> {
    let folder = repository(folder)?;
    match action {
        BranchAction::Create { name } => {
            check_branch(folder, &name)?;
            run(folder, &["switch", "--create", &name]).map(|_| format!("Branch «{name}» angelegt"))
        }
        BranchAction::Switch { name } => {
            check_branch(folder, &name)?;
            run(folder, &["switch", "--no-guess", &name]).map(|_| format!("Auf Branch «{name}» gewechselt"))
        }
        BranchAction::Merge { name } => {
            check_branch(folder, &name)?;
            match run(folder, &["merge", "--no-edit", &name]) {
                Ok(_) => Ok(format!("«{name}» zusammengeführt")),
                Err(_) if folder.join(".git/MERGE_HEAD").exists() => Ok("Beide Seiten haben dieselbe Stelle geändert. Öffne die markierten Dateien, entscheide dich und speichere sie mit einem Commit.".into()),
                Err(error) => Err(error),
            }
        }
        BranchAction::Abort => run(folder, &["merge", "--abort"]).map(|_| "Zusammenführen abgebrochen".into()),
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_overview(folder: std::path::PathBuf) -> Result<Overview, String> {
    blocking(move || overview(&folder)).await
}

#[tauri::command]
pub async fn git_init(folder: std::path::PathBuf) -> Result<(), String> {
    blocking(move || init(&folder)).await
}

#[tauri::command]
pub async fn git_diff(folder: std::path::PathBuf, file: String) -> Result<String, String> {
    blocking(move || diff(&folder, &file)).await
}

#[tauri::command]
pub async fn git_commit(folder: std::path::PathBuf, files: Vec<String>, message: String) -> Result<(), String> {
    blocking(move || commit(&folder, &files, &message)).await
}

#[tauri::command]
pub async fn git_branch(folder: std::path::PathBuf, action: BranchAction) -> Result<String, String> {
    blocking(move || branch(&folder, action)).await
}

/// Push or pull, only after a click of the user. Pulling never merges on its own.
#[tauri::command]
pub async fn git_sync(folder: std::path::PathBuf, push: bool) -> Result<String, String> {
    blocking(move || {
        let folder = repository(&folder)?;
        if push {
            run(folder, &["push", "--set-upstream", "origin", "HEAD"]).map(|_| "Hochgeladen".into())
        } else {
            run(folder, &["pull", "--ff-only"]).map(|_| "Heruntergeladen".into())
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        assert!(!overview(temp.path()).unwrap().repo);
        init(temp.path()).unwrap();
        assert!(init(temp.path()).is_err());
        for (name, value) in [("user.name", "Test"), ("user.email", "test@example.com"), ("core.autocrlf", "false"), ("commit.gpgsign", "false")] {
            run(temp.path(), &["config", name, value]).unwrap();
        }
        temp
    }

    fn write(folder: &Path, name: &str, text: &str) {
        fs::write(folder.join(name), text).unwrap();
    }

    fn save(folder: &Path, name: &str, text: &str) {
        write(folder, name, text);
        commit(folder, &[name.into()], "Stand").unwrap();
    }

    #[test]
    fn commits_only_the_chosen_files() {
        let temp = repo();
        let folder = temp.path();
        write(folder, "Grün.ino", "void setup() {}\n");
        write(folder, "b.h", "int b;\n");
        assert_eq!(diff(folder, "b.h").unwrap(), "+int b;\n");
        commit(folder, &["Grün.ino".into()], "Erster Stand").unwrap();
        let state = overview(folder).unwrap();
        assert_eq!(state.branch, "main");
        assert_eq!(state.log[0].subject, "Erster Stand");
        assert!(state.changes.iter().any(|change| change.path == "b.h" && change.state == "??"));
        assert!(!state.changes.iter().any(|change| change.path == "Grün.ino"));
        write(folder, "Grün.ino", "void setup() { }\n");
        assert!(diff(folder, "Grün.ino").unwrap().contains("+void setup() { }"));
        fs::remove_file(folder.join("Grün.ino")).unwrap();
        commit(folder, &["Grün.ino".into()], "Gelöscht").unwrap();
        assert!(commit(folder, &["b.h".into()], "  ").is_err());
        assert!(commit(folder, &[], "x").is_err());
        assert!(commit(folder, &["../fremd.txt".into()], "x").is_err());
        assert!(diff(folder, "C:/Windows/win.ini").is_err());
    }

    #[test]
    fn a_conflict_can_be_solved_or_aborted() {
        let temp = repo();
        let folder = temp.path();
        save(folder, "a.h", "alt\n");
        branch(folder, BranchAction::Create { name: "versuch".into() }).unwrap();
        save(folder, "a.h", "versuch\n");
        branch(folder, BranchAction::Switch { name: "main".into() }).unwrap();
        save(folder, "a.h", "main\n");
        let merge = || branch(folder, BranchAction::Merge { name: "versuch".into() }).unwrap();
        merge();
        assert!(overview(folder).unwrap().merging);
        assert!(overview(folder).unwrap().changes.iter().any(|change| conflicted(&change.state)));
        assert!(commit(folder, &["a.h".into()], "Merge").is_err());
        branch(folder, BranchAction::Abort).unwrap();
        assert_eq!(fs::read_to_string(folder.join("a.h")).unwrap(), "main\n");
        merge();
        save(folder, "a.h", "beide\n");
        assert!(!overview(folder).unwrap().merging);
    }

    #[test]
    fn branch_names_cannot_be_options() {
        let temp = repo();
        save(temp.path(), "a.h", "a\n");
        for name in ["--force", "-f", "a b", "a..b", ""] {
            assert!(branch(temp.path(), BranchAction::Create { name: name.into() }).is_err(), "{name}");
        }
    }

    #[test]
    fn a_repository_further_up_does_not_count() {
        let temp = repo();
        let inner = temp.path().join("Projekt");
        fs::create_dir(&inner).unwrap();
        assert!(!overview(&inner).unwrap().repo);
        assert!(commit(&inner, &["a".into()], "x").is_err());
    }

    #[test]
    fn reads_status_and_log_lines() {
        let changes = parse_status(" M a b.ino\0?? neu.h\0");
        assert_eq!(changes[0], Change { state: " M".into(), path: "a b.ino".into() });
        assert_eq!(changes[1].path, "neu.h");
        assert_eq!(parse_log("abc\x1f12\x1fIch\x1fText\n")[0].subject, "Text");
    }
}
