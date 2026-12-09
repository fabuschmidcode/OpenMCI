// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask } from "../dialogs";
import { useEffect, useState } from "react";

type Change = { state: string; path: string };
type Overview = {
  installed: boolean; repo: boolean; branch: string; branches: string[]; changes: Change[];
  log: { id: string; date: number; author: string; subject: string }[]; remote: string; ahead: number | null; behind: number | null; merging: boolean;
};

const conflicted = (state: string) => state.includes("U") || state === "AA" || state === "DD";
const label = (state: string) => conflicted(state) ? "Konflikt" : state === "??" || state.includes("A") ? "neu" : state.includes("D") ? "gelöscht" : "geändert";

/** Local version control of a project. The network is only used by the two buttons at the bottom. */
export function GitPage({ folder, name, busy, run, setStatus, saveAll, reload, openFile }: {
  folder: string; name: string; busy: boolean;
  run(action: () => Promise<void>): void; setStatus(text: string): void;
  /** Saves every open file of the project. */
  saveAll(): Promise<void>;
  /** Reads the open files again after Git changed them. */
  reload(): Promise<void>;
  openFile(path: string): void;
}) {
  const [state, setState] = useState<Overview>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [branchName, setBranchName] = useState("");
  const [other, setOther] = useState("");
  const [diff, setDiff] = useState<{ path: string; text: string }>();
  const [error, setError] = useState("");
  async function load() {
    const next = await invoke<Overview>("git_overview", { folder });
    setState(next);
    setDiff(undefined);
    setOther("");
  }
  useEffect(() => { setState(undefined); setError(""); load().catch(reason => setError(String(reason))); }, [folder]);

  /** Runs one Git action. `changesFiles` reads the open files again afterwards. */
  async function perform(work: () => Promise<string | void>, changesFiles = false) {
    setError("");
    try {
      await saveAll();
      const text = await work();
      if (text) setStatus(text);
    } catch (reason) {
      setError(String(reason));
    }
    if (changesFiles) await reload();
    await load();
  }
  const act = (work: () => Promise<string | void>, changesFiles = false) => run(() => perform(work, changesFiles));
  const branch = (action: "create" | "switch", target: string) => act(() => invoke<string>("git_branch", { folder, action: { action, name: target } }), action === "switch");

  if (!state) return <div className="page"><header className="page-head"><h1>Git</h1></header>{error ? <p role="alert" className="callout danger">{error}</p> : <p role="status">Wird gelesen …</p>}</div>;
  const chosen = state.changes.map(change => change.path).filter(path => !skipped.includes(path));
  return <div className="page">
    <header className="page-head">
      <h1>Git · {name}</h1>
      <p>Speichert Zwischenstände deines Projekts auf diesem PC. Ins Internet geht nur etwas, wenn du unten darauf klickst.</p>
    </header>
    {error && <p role="alert" className="callout danger"><span className="git-message">{error}</span></p>}
    {!state.installed && <p className="callout warn">Git ist auf diesem PC nicht installiert. Ohne Git kannst du weiterhin Versionen unter «Projekte» sichern.</p>}
    {state.installed && !state.repo && <section className="card">
      <p>Dieses Projekt ist noch nicht unter Git.</p>
      <div className="pin-tools"><button className="primary" disabled={busy} onClick={() => act(async () => { await invoke("git_init", { folder }); return "Git eingerichtet"; })}>Git für dieses Projekt einrichten</button></div>
      <p className="muted library-location">{folder}</p>
    </section>}
    {state.repo && <>
      {state.merging && <div className="callout warn">Das Zusammenführen wartet auf dich: Öffne die Dateien mit Konflikt, lösche die Markierungen und mach einen Commit.
        <button disabled={busy} onClick={() => act(() => invoke<string>("git_branch", { folder, action: { action: "abort" } }), true)}>Abbrechen</button></div>}
      <section className="card">
        <div className="card-head"><h2>Änderungen</h2><button className="ghost" disabled={busy} onClick={() => run(load)}>Neu lesen</button></div>
        {!state.changes.length && <p className="muted">Alles ist gesichert.</p>}
        {state.changes.map(change => <div className="git-change" key={change.path} data-conflict={conflicted(change.state)}>
          <label><input type="checkbox" checked={!skipped.includes(change.path)} disabled={busy} onChange={event => setSkipped(event.target.checked ? skipped.filter(path => path !== change.path) : [...skipped, change.path])} /> {change.path}</label>
          <span className="muted">{label(change.state)}</span>
          {/\.(ino|h|hpp|c|cpp)$/i.test(change.path) && !change.state.includes("D") && <button className="ghost" disabled={busy} onClick={() => openFile(change.path)}>Öffnen</button>}
          {!change.state.includes("D") && <button className="ghost" onClick={() => diff?.path === change.path ? setDiff(undefined)
            : void invoke<string>("git_diff", { folder, file: change.path }).then(text => setDiff({ path: change.path, text }), reason => setError(String(reason)))}>Unterschied</button>}
          {diff?.path === change.path && <pre className="diff-view">{diff.text.split("\n").map((line, index) => <div key={index} className={/^\+(?!\+\+)/.test(line) ? "diff-add" : /^-(?!--)/.test(line) ? "diff-del" : undefined}>{line || " "}</div>)}</pre>}
        </div>)}
        {state.changes.length > 0 && <form className="pin-tools" onSubmit={event => { event.preventDefault(); act(async () => {
          await invoke("git_commit", { folder, files: chosen, message });
          setMessage("");
          return "Commit gespeichert";
        }); }}>
          <input className="version-note" aria-label="Beschreibung" placeholder="Was hast du geändert?" maxLength={500} value={message} onChange={event => setMessage(event.target.value)} />
          <button className="primary" disabled={busy || !message.trim() || !chosen.length}>Commit ({chosen.length})</button>
        </form>}
      </section>
      <section className="card">
        <div className="card-head"><h2>Branches</h2></div>
        <p>Aktiv: <strong>{state.branch || "kein Branch"}</strong></p>
        {state.branches.length > 1 && <div className="pin-tools">
          <select aria-label="Anderer Branch" value={other} disabled={busy} onChange={event => setOther(event.target.value)}><option value="">Branch wählen</option>{state.branches.filter(entry => entry !== state.branch).map(entry => <option key={entry}>{entry}</option>)}</select>
          <button disabled={busy || !other || state.merging} onClick={() => branch("switch", other)}>Wechseln</button>
          <button disabled={busy || !other || state.merging} onClick={() => run(async () => {
            if (await ask(`«${other}» in «${state.branch}» zusammenführen?`, "Branch zusammenführen")) await perform(() => invoke<string>("git_branch", { folder, action: { action: "merge", name: other } }), true);
          })}>In {state.branch} zusammenführen</button>
        </div>}
        <form className="pin-tools" onSubmit={event => { event.preventDefault(); branch("create", branchName.trim()); setBranchName(""); }}>
          <input aria-label="Name des neuen Branches" placeholder="Neuer Branch" maxLength={60} value={branchName} onChange={event => setBranchName(event.target.value)} />
          <button disabled={busy || !branchName.trim() || !state.log.length}>Anlegen</button>
        </form>
      </section>
      <section className="card">
        <div className="card-head"><h2>Verlauf</h2></div>
        {!state.log.length && <p className="muted">Noch kein Commit.</p>}
        {state.log.map(entry => <p key={entry.id} className="git-log" translate="no"><code>{entry.id}</code> {entry.subject} <span className="muted">{new Date(entry.date * 1000).toLocaleString("de-CH")} · {entry.author}</span></p>)}
      </section>
      {state.remote && <section className="card">
        <div className="card-head"><h2>Server</h2></div>
        <p className="muted library-location">{state.remote}</p>
        <p>{state.ahead === null ? "Noch nie abgeglichen." : `${state.ahead} Commits noch nicht hochgeladen. ${state.behind} waren beim letzten Abgleich neu auf dem Server.`}</p>
        <div className="pin-tools">
          <button disabled={busy} onClick={() => run(async () => {
            if (await ask(`Alle Commits von «${state.branch}» an ${state.remote} senden?`, { title: "Ins Internet hochladen", kind: "warning", okLabel: "Hochladen", cancelLabel: "Abbrechen" })) await perform(() => invoke<string>("git_sync", { folder, push: true }));
          })}>Hochladen (push)</button>
          <button disabled={busy} onClick={() => act(() => invoke<string>("git_sync", { folder, push: false }), true)}>Herunterladen (pull)</button>
        </div>
      </section>}
    </>}
  </div>;
}
