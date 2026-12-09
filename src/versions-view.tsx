// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { NONE } from "./compare-view";
import { isAutomatic, projectNameError, type Change, type History } from "./library";

type Target = { name: string; path: string };

function formatDate(seconds: number) {
  return seconds ? new Date(seconds * 1000).toLocaleString("de-CH", { dateStyle: "short", timeStyle: "short" }) : "";
}

/** One chip per sketch that changed; a click shows the changed lines. */
function Changes({ changes, busy, show }: { changes: Change[]; busy: boolean; show(change: Change): void }) {
  const same = changes.filter(change => change.state === "same").length;
  return <div className="change-row">
    {changes.filter(change => change.state !== "same").map(change => <button key={change.sketch} className="change-chip" data-state={change.state}
      disabled={busy} title="Geänderte Zeilen im Vergleich anzeigen" onClick={() => show(change)}>
      <strong>{change.sketch}</strong>
      {change.state === "new" ? <span className="plus">neu</span> : change.state === "removed" ? <span className="minus">entfernt</span>
        : change.added + change.removed === 0 ? <span>Nebendateien</span>
        : <><span className="plus">+{change.added}</span><span className="minus">−{change.removed}</span></>}
    </button>)}
    {same > 0 && <span className="change-same">{same === changes.length ? "Keine Änderungen" : `${same} unverändert`}</span>}
  </div>;
}

/** History of a project: the current state on top, then every version with what it changed. */
export function Timeline({ project, projects, targets, refresh, busy, run, compare, restore, copy }: {
  project: string;
  /** Names next to this project, to check the name of a copy. */
  projects: string[];
  targets: Target[];
  /** Changes whenever versions may have changed, to reload the list. */
  refresh: number;
  busy: boolean;
  run: (action: () => Promise<void>) => void;
  /** Shows two states of a sketch in the comparer: version names, "" for now, `NONE` for not there. */
  compare: (sketch: string, before: string, after: string) => void;
  restore: (version: string, target?: string) => Promise<void>;
  copy: (version: string, name: string) => Promise<void>;
}) {
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<Record<string, string>>({});
  const [copyOf, setCopyOf] = useState<{ version: string; name: string }>();
  useEffect(() => {
    invoke<History>("project_history", { group: project })
      .then(next => { setHistory(next); setError(""); })
      .catch(reason => setError(String(reason)));
  }, [project, refresh]);

  if (error) return <p role="alert" className="callout danger">{error}</p>;
  if (!history) return <p className="version-empty" role="status">Verlauf wird geladen …</p>;
  const { versions, working } = history;
  const latest = versions[0]?.name;
  const shown = versions.filter(version => !filter || version.changes.some(change => change.sketch === filter && change.state !== "same"));
  const pending = working.some(change => change.state !== "same");
  const copyError = copyOf?.name.trim() ? projectNameError(copyOf.name, projects) : undefined;
  return <>
    {targets.length > 1 && versions.length > 0 && <div className="pin-tools">
      <label>Zeige Versionen mit Änderungen an <select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">allen Sketches</option>
        {targets.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
      </select></label>
    </div>}
    <div className="version-list">
      <div className="version-row version-now" data-pending={pending}>
        <div className="version-head"><strong>Aktueller Stand</strong>
          <span className="version-date">{!latest ? "noch nie gesichert" : pending ? `geändert seit ${latest}` : `gleich wie ${latest}`}</span></div>
        {working.length > 0 && <Changes changes={working} busy={busy}
          show={change => compare(change.sketch, change.state === "new" ? NONE : latest ?? NONE, change.state === "removed" ? NONE : "")} />}
      </div>
      {shown.map(version => {
        const previous = versions[versions.indexOf(version) + 1]?.name;
        const chosen = scope[version.name] ?? "";
        return <div className="version-row" key={version.name}>
          <div className="version-head"><strong>{version.name}</strong><span className="version-date">{formatDate(version.created)}</span>
            {isAutomatic(version.name) && <span className="chip chip-muted">automatisch</span>}</div>
          {version.note && <p>{version.note}</p>}
          <Changes changes={version.changes} busy={busy}
            show={change => compare(change.sketch, change.state === "new" ? NONE : previous ?? NONE, change.state === "removed" ? NONE : version.name)} />
          <details className="version-more">
            <summary>Aktionen</summary>
            <div className="pin-tools">
              <select aria-label="Sketch" value={chosen} onChange={event => setScope(all => ({ ...all, [version.name]: event.target.value }))}>
                <option value="">Alle Sketches</option>
                {targets.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
              </select>
              <button disabled={busy || !chosen} title={chosen ? undefined : "Wähle links einen Sketch zum Vergleichen"}
                onClick={() => compare(chosen, version.name, "")}>Mit aktuellem Stand vergleichen</button>
              <button disabled={busy} onClick={() => run(() => restore(version.name, chosen || undefined))}>Zurückgehen</button>
              <button disabled={busy} onClick={() => setCopyOf({ version: version.name, name: "" })}>Als neues Projekt</button>
            </div>
            {copyOf?.version === version.name && <div className="pin-tools">
              <input className="board-search" aria-label="Name des neuen Projekts" placeholder="Name des neuen Projekts" maxLength={64} autoFocus
                value={copyOf.name} onChange={event => setCopyOf({ version: version.name, name: event.target.value })} />
              <button className="primary" disabled={busy || !copyOf.name.trim() || !!copyError}
                onClick={() => run(async () => { await copy(version.name, copyOf.name.trim()); setCopyOf(undefined); })}>Kopie anlegen</button>
              <button className="ghost" onClick={() => setCopyOf(undefined)}>Abbrechen</button>
              {copyError && <span className="field-error">{copyError}</span>}
            </div>}
          </details>
        </div>;
      })}
    </div>
    {!versions.length && <p className="version-empty">Noch keine Version gesichert. Sichere oben den ersten Stand, dann siehst du hier, was sich seither geändert hat.</p>}
    {versions.length > 0 && !shown.length && <p className="version-empty">In keiner Version wurde «{filter}» geändert.</p>}
  </>;
}
