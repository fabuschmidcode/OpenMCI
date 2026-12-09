// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { joinPath, namesIn, projectNameError, showPath, sketchFolderName } from "../library";
import type { Template } from "../extensions";
import type { ProjectGroup } from "../project";

export type NewSketchRequest = { project: string; create: boolean; sketch: string; importFile: boolean; template?: Template;
  /** Tasks in blocks instead of one program. */
  rtos: boolean };
const NEW = "\u0000";

/** Asks for project and sketch name. OpenMCI picks the folder itself, so no file dialog appears. */
export function NewSketchDialog({ groups, folders, project, parent, folder, templates, close, submit }: {
  groups: ProjectGroup[];
  /** Paths of all library folders, to keep names in a folder unique. */
  folders: string[];
  /** Library folder a new project goes into; "" is the top level. */
  parent: string;
  /** Project to add the sketch to; without it a new project is created. */
  project?: string;
  /** Library folder, shown so the user knows where the files end up. */
  folder: string;
  templates: Template[];
  close(): void;
  submit(request: NewSketchRequest): Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(groups.some(group => group.name === project) ? project! : NEW);
  const [projectName, setProjectName] = useState("");
  const [sketch, setSketch] = useState("");
  const [template, setTemplate] = useState("");
  const [rtos, setRtos] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  const creating = choice === NEW;
  const group = groups.find(entry => entry.name === choice);
  const folderName = sketchFolderName(sketch);
  const projectError = creating && projectName.trim() ? projectNameError(projectName, namesIn(parent, [...groups.map(entry => entry.name), ...folders])) : undefined;
  const sketchError = sketch.trim() && !folderName ? "Verwende Buchstaben oder Zahlen."
    : group?.targets.some(target => target.name.toLowerCase() === folderName.toLowerCase()) ? "Diesen Sketch gibt es im Projekt schon." : undefined;
  const ready = !working && !!folderName && !sketchError && (!creating || (!!projectName.trim() && !projectError));
  const target = creating ? joinPath(parent, projectName.trim()) : choice;

  async function go(importFile: boolean) {
    if (!ready) return;
    setWorking(true);
    setError("");
    try {
      await submit({ project: target, create: creating, sketch: folderName, importFile, rtos, template: importFile || rtos ? undefined : templates[Number(template || -1)] });
    } catch (reason) {
      setError(String(reason));
    } finally {
      setWorking(false);
    }
  }

  return <dialog ref={dialog} className="dialog new-dialog" onCancel={event => { event.preventDefault(); if (!working) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void go(false); }}>
      <h2>{creating ? "Neues Projekt" : "Neuer Sketch"}</h2>
      <p className="muted">Ein Projekt fasst zusammengehörende Sketches zusammen, z. B. Sender, Empfänger und Debug.</p>
      <label className="field"><span className="field-label">Projekt</span>
        <select value={choice} disabled={working} onChange={event => setChoice(event.target.value)}>
          <option value={NEW}>＋ Neues Projekt{parent && ` in «${showPath(parent)}»`}</option>
          {groups.map(entry => <option key={entry.name} value={entry.name}>{showPath(entry.name)}</option>)}
        </select></label>
      {creating && <label className="field"><span className="field-label">Name des Projekts</span>
        <input autoFocus maxLength={64} placeholder="z. B. ESP-Now Fernbedienung" value={projectName} disabled={working}
          onChange={event => setProjectName(event.target.value)} />
        {projectError && <span className="field-error">{projectError}</span>}</label>}
      <label className="field"><span className="field-label">{creating ? "Erster Sketch" : "Name des Sketches"}</span>
        <input autoFocus={!creating} maxLength={64} placeholder="z. B. Sender" value={sketch} disabled={working}
          onChange={event => setSketch(event.target.value)} />
        {sketchError && <span className="field-error">{sketchError}</span>}</label>
      <fieldset className="mode-choice"><legend className="field-label">Programmierart</legend>
        {[["Normal", "Ein Programm mit setup() und loop()"], ["FreeRTOS", "Mehrere Tasks in eigenen Blöcken, nur für ESP32"]].map(([label, text], index) => <label key={label} data-active={rtos === !!index}>
          <input type="radio" name="mode" checked={rtos === !!index} disabled={working} onChange={() => setRtos(!!index)} />
          <span><strong>{label}</strong><span className="muted">{text}</span></span></label>)}
      </fieldset>
      {!rtos && <label className="field"><span className="field-label">Vorlage</span>
        <select value={template} disabled={working} onChange={event => setTemplate(event.target.value)}>
          <option value="">Leerer Sketch</option>
          {templates.map((entry, index) => <option key={index} value={index}>{entry.name}</option>)}
        </select>
        {templates[Number(template || -1)]?.description && <span className="muted">{templates[Number(template)].description}</span>}</label>}
      {folderName && (!creating || projectName.trim()) && <p className="new-path" title="OpenMCI legt diesen Ordner selbst an">
        {folder}\{target.replaceAll("/", "\\")}\Sketches\<strong>{folderName}</strong></p>}
      {error && <p role="alert" className="callout danger">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="ghost" disabled={working} onClick={close}>Abbrechen</button>
        <button type="button" disabled={!ready} title="Kopiert einen Sketch von deinem PC in das Projekt" onClick={() => void go(true)}>Vorhandenen Sketch importieren …</button>
        <button type="submit" className="primary" disabled={!ready}>Anlegen</button>
      </div>
    </form>
  </dialog>;
}
