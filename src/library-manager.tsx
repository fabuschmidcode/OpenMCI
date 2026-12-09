// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import type { IncludeFinding, LibraryOption } from "./include-installer";

type CliResult = { success: boolean; stdout: string; stderr: string };

export function LibraryManager({ busy, run, autoInstall, setAutoInstall, importLibrary, context, bind }: {
  busy: boolean; run: (action: () => Promise<void>) => void;
  autoInstall: boolean; setAutoInstall: (value: boolean) => void; importLibrary?: () => void;
  context?: IncludeFinding;
  /** Fixed versions of the open sketch; missing without one. */
  bind?: { bound: Record<string, string>; change(next: Record<string, string>): Promise<void> };
}) {
  const [query, setQuery] = useState(context?.header.replace(/\.h$/, "") ?? "");
  const [results, setResults] = useState<LibraryOption[] | undefined>(context?.candidates.length ? context.candidates : undefined);
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  async function search() {
    setMessage("");
    try {
      setResults(await invoke<LibraryOption[]>("search_libraries", { query }));
      setVersions({});
    } catch (error) {
      setMessage(String(error));
      setResults(undefined);
    }
  }
  async function bindVersion(name: string, version: string) {
    if (!bind) return;
    setMessage(`${name} ${version} wird für diesen Sketch geladen …`);
    try {
      await invoke("store_library_version", { name, version });
      await bind.change({ ...bind.bound, [name]: version });
      setMessage(`Dieser Sketch verwendet ab jetzt immer ${name} ${version}. Andere Sketches sind nicht betroffen.`);
    } catch (error) {
      setMessage(String(error));
    }
  }
  async function manage(command: string, args?: Record<string, string>) {
    setMessage(command === "update_library_catalogue" ? "Katalog wird aktualisiert …" : "Bibliothek wird installiert …");
    try {
      const result = await invoke<CliResult>(command, args);
      setMessage([result.success ? "Erfolgreich" : "Fehlgeschlagen", result.stdout, result.stderr].filter(Boolean).join("\n"));
    } catch (error) {
      setMessage(String(error));
    }
  }
  return <div className="board-manager">
    <h2>Arduino-Bibliotheken</h2>
    {context && <section className="board-row" aria-label="Ausgewähltes Include"><div>
      <strong>{context.header}</strong><p>{context.detail}</p>
      {context.location && <p className="library-location">{context.location}</p>}
    </div></section>}
    <div className="pin-tools">
      <label><input type="checkbox" checked={autoInstall} onChange={event => setAutoInstall(event.target.checked)} /> Eindeutige Includes automatisch installieren</label>
      {importLibrary && <button disabled={busy} onClick={importLibrary}>Bibliothek in Sketch importieren</button>}
    </div>
    <form className="pin-tools" onSubmit={event => { event.preventDefault(); if (!busy && query.trim()) run(search); }}>
      <label>Bibliothek <input className="board-search" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} /></label>
      <button disabled={busy || !query.trim()}>Suchen</button>
      <button type="button" disabled={busy} onClick={() => run(() => manage("update_library_catalogue"))}>Katalog aktualisieren</button>
    </form>
    {message && <pre role="status" className="library-message">{message}</pre>}
    {results?.length === 0 && <p>Keine passende Bibliothek gefunden.</p>}
    {results?.map(library => <div className="board-row" key={library.name}>
      <div><strong>{library.name}</strong><p>{library.description}</p></div>
      <div className="pin-tools">
        <label>Version <select disabled={busy} value={versions[library.name] ?? library.versions[0]}
          onChange={event => setVersions(current => ({ ...current, [library.name]: event.target.value }))}>
          {library.versions.map(version => <option key={version}>{version}</option>)}
        </select></label>
        <button disabled={busy} onClick={() => run(() => manage("install_catalogue_library", {
          name: library.name, version: versions[library.name] ?? library.versions[0],
        }))}>Installieren</button>
        {bind && <button disabled={busy} title="Lädt die Version in einen eigenen Speicher. Nur dieser Sketch verwendet sie."
          onClick={() => run(() => bindVersion(library.name, versions[library.name] ?? library.versions[0]))}>Für diesen Sketch festlegen</button>}
        {bind?.bound[library.name] && <span className="chip">Fest: {bind.bound[library.name]}</span>}
      </div>
    </div>)}
  </div>;
}
