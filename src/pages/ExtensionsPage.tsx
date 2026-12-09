// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "../dialogs";
import { useState } from "react";
import boards from "../boards.json";
import { chipNames, draftBoard, ownExtension, ownName, permissionLabels, type BoardDraft, type LoadedExtension } from "../extensions";

const emptyDraft: BoardDraft = { name: "", chip: "ESP32-S3", fqbn: "", left: "", right: "" };
const toDataUrl = (svg: string) => `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(svg)))}`;

/** Imported extensions, own templates and own boards. */
export function ExtensionsPage({ loaded, changed, busy, run, setStatus, templateSource }: {
  loaded: LoadedExtension[]; changed(next: LoadedExtension[]): void;
  busy: boolean; run(action: () => Promise<void>): void; setStatus(text: string): void;
  /** Open main sketch that can become a template. */
  templateSource?: { source: string; generator?: unknown };
}) {
  const own = ownExtension(loaded);
  const [draft, setDraft] = useState(emptyDraft);
  const [templateName, setTemplateName] = useState("");
  const [error, setError] = useState("");
  const result = draftBoard(draft);
  const started = draft.name || draft.left || draft.right;
  const set = (next: Partial<BoardDraft>) => setDraft(current => ({ ...current, ...next }));
  const act = (work: () => Promise<LoadedExtension[] | undefined>, message: string) => run(async () => {
    setError("");
    try {
      const next = await work();
      if (!next) return;
      changed(next);
      setStatus(message);
    } catch (reason) {
      setError(String(reason));
    }
  });
  const saveOwn = (next: Partial<typeof own>) => invoke<LoadedExtension[]>("save_extension", { extension: { ...own, ...next } });
  const confirmRemoval = (what: string) => ask(`${what} löschen?`, { title: "Löschen", kind: "warning", okLabel: "Löschen", cancelLabel: "Abbrechen" });

  return <div className="page">
    <header className="page-head"><h1>Erweiterungen</h1>
      <p>Erweiterungen bringen Vorlagen und Boards mit. Sie enthalten nur Daten. OpenMCI führt daraus nie Programme aus.</p></header>
    {error && <p role="alert" className="callout danger">{error}</p>}
    <section className="card">
      <div className="card-head"><h2>Installiert</h2>
        <button disabled={busy} onClick={() => act(async () => {
          const path = await open({ title: "Erweiterung auswählen", filters: [{ name: "OpenMCI-Erweiterung", extensions: ["json"] }] });
          return typeof path === "string" ? invoke<LoadedExtension[]>("import_extension", { path }) : undefined;
        }, "Erweiterung hinzugefügt")}>Datei hinzufügen</button></div>
      {!loaded.length && <p className="muted">Noch keine Erweiterungen.</p>}
      {loaded.map(({ file, extension, error }) => <div className="board-row" key={file}>
        <div><strong>{extension?.name ?? file}</strong> {extension?.version && <span className="chip chip-muted">{extension.version}</span>}
          <p className="muted">{error ?? extension?.description}</p>
          {extension && <p className="chip-row">{extension.permissions.map(permission => <span className="chip" key={permission}>{permissionLabels[permission]}</span>)}
            <span className="muted">{extension.templates.length} Vorlagen · {extension.boards.length} Boards</span></p>}</div>
        {extension?.name !== ownName && <button disabled={busy} onClick={() => act(async () => await confirmRemoval(`Erweiterung «${extension?.name ?? file}»`) ? invoke<LoadedExtension[]>("remove_extension", { file }) : undefined, "Erweiterung gelöscht")}>Löschen</button>}
      </div>)}
    </section>
    <section className="card">
      <div className="card-head"><h2>Eigene Vorlagen</h2></div>
      <p className="muted">Der offene Sketch wird zur Vorlage für neue Sketches.</p>
      <form className="pin-tools" onSubmit={event => { event.preventDefault(); if (!templateSource) return; act(async () => {
        const name = templateName.trim();
        const next = await saveOwn({ templates: [...own.templates.filter(entry => entry.name !== name), { name, source: templateSource.source, ...templateSource.generator ? { generator: templateSource.generator } : {} }] });
        setTemplateName("");
        return next;
      }, "Vorlage gespeichert"); }}>
        <input aria-label="Name der Vorlage" placeholder="Name der Vorlage" maxLength={60} value={templateName} onChange={event => setTemplateName(event.target.value)} />
        <button disabled={busy || !templateSource || !templateName.trim()} title={templateSource ? undefined : "Öffne zuerst einen Sketch"}>Offenen Sketch als Vorlage speichern</button>
      </form>
      {own.templates.map(template => <div className="board-row" key={template.name}><strong>{template.name}</strong>
        <button disabled={busy} onClick={() => act(async () => await confirmRemoval(`Vorlage «${template.name}»`) ? saveOwn({ templates: own.templates.filter(entry => entry !== template) }) : undefined, "Vorlage gelöscht")}>Löschen</button></div>)}
    </section>
    <section className="card">
      <div className="card-head"><h2>Eigenes Board</h2></div>
      <p className="muted">Beschreibe die Pins so, wie sie auf dem Board stehen, von oben (USB oben oder unten, wie du es vor dir hast) nach unten. Danach erscheint das Board im Pin-Designer und in den Live-Pins.</p>
      {own.boards.map(board => <div className="board-row" key={board.id}><div><strong>{board.name}</strong><p className="muted">{board.fqbn}</p></div>
        <button disabled={busy} onClick={() => act(async () => await confirmRemoval(`Board «${board.name}»`) ? saveOwn({ boards: own.boards.filter(entry => entry !== board) }) : undefined, "Board gelöscht")}>Löschen</button></div>)}
      <div className="device-form">
        <label>Name <input value={draft.name} maxLength={60} placeholder="z. B. Mein Steuergerät" onChange={event => set({ name: event.target.value })} /></label>
        <label>Chip <select value={draft.chip} onChange={event => set({ chip: event.target.value })}>{chipNames.map(chip => <option key={chip}>{chip}</option>)}</select></label>
        <label>Kompilieren als <select value={draft.fqbn} onChange={event => set({ fqbn: event.target.value })}>
          <option value="">Board wählen</option>{boards.filter(board => board.fqbn.startsWith("esp32:") && !board.id.startsWith("eigen-")).map(board => <option key={board.id} value={board.fqbn}>{board.name}</option>)}
        </select></label>
        <label>Linke Seite <textarea rows={8} value={draft.left} placeholder={"3V3\nGND\nD0 = 1\nD1 = 2"} onChange={event => set({ left: event.target.value })} /></label>
        <label>Rechte Seite <textarea rows={8} value={draft.right} placeholder={"5V\nGND\n43\n44"} onChange={event => set({ right: event.target.value })} /></label>
        <label>Bild (SVG, freiwillig) <button type="button" disabled={busy} onClick={() => run(async () => {
          const path = await open({ title: "Bild des Boards auswählen", filters: [{ name: "SVG-Bild", extensions: ["svg"] }] });
          if (typeof path !== "string") return;
          try { set({ picture: toDataUrl(await invoke<string>("read_picture", { path })) }); } catch (reason) { setError(String(reason)); }
        })}>{draft.picture ? "Anderes Bild" : "Bild wählen"}</button>
          {draft.picture && <img className="board-picture" src={draft.picture} alt="Bild des Boards" />}</label>
        <div className="pin-tools"><button className="primary" disabled={busy || !result.board} onClick={() => act(async () => {
          const board = result.board!;
          const next = await saveOwn({ boards: [...own.boards.filter(entry => entry.id !== board.id), board] });
          setDraft(emptyDraft);
          return next;
        }, "Board gespeichert")}>Board speichern</button></div>
      </div>
      {started && result.problems.map(problem => <p key={problem} className="field-error">{problem}</p>)}
      {result.board && <p className="muted">{result.board.pins.editable.length} Pins frei wählbar: {result.board.pins.editable.map(pin => `GPIO ${pin}`).join(", ")}</p>}
    </section>
  </div>;
}
