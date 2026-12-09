// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";

export type Hit = { file: string; path: string; line: number; column: number; text: string };

/** Text search over all source files of the open sketch. */
export function SearchPanel({ path, open }: { path?: string; open(hit: Hit): void }) {
  const [query, setQuery] = useState("");
  const [exact, setExact] = useState(false);
  const [hits, setHits] = useState<Hit[]>();
  const [error, setError] = useState("");
  if (!path) return <p className="panel-empty">Öffne zuerst einen Sketch.</p>;
  async function search() {
    setError("");
    try {
      setHits(await invoke<Hit[]>("search_sketch", { path, query, exact }));
    } catch (problem) {
      setHits(undefined);
      setError(String(problem));
    }
  }
  return <div className="search-panel">
    <form className="search-form" onSubmit={event => { event.preventDefault(); void search(); }}>
      <input autoFocus aria-label="Im Sketch suchen" placeholder="In allen Dateien des Sketches suchen (gespeicherter Stand)" value={query} onChange={event => setQuery(event.target.value)} />
      <label><input type="checkbox" checked={exact} onChange={event => setExact(event.target.checked)} /> Gross-/Kleinschreibung</label>
      <button disabled={!query.trim()}>Suchen</button>
    </form>
    {error && <p role="alert" className="panel-empty">{error}</p>}
    {hits && <>
      <p className="panel-note" role="status">{hits.length ? `${hits.length} Treffer${hits.length === 500 ? " (Anzeige begrenzt)" : ""}` : "Keine Treffer"}</p>
      <ul className="diagnostics">{hits.map(hit => <li key={`${hit.path}:${hit.line}`}>
        <button onClick={() => open(hit)}><span className="diag-message">{hit.text}</span><span className="diag-place">{hit.file}:{hit.line}</span></button>
      </li>)}</ul>
    </>}
  </div>;
}
