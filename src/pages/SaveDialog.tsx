// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/icons";

/** Asks on saving whether this is just a save or a new version of the project with a short title. */
export function SaveDialog({ project, version, close, save }: {
  project: string;
  /** Name the new version would get, e.g. "V4". */
  version: string;
  close(): void;
  /** Saves; with a title the state of the whole project is also kept as a new version. */
  save(title?: string): Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function go(asVersion: boolean) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await save(asVersion ? title.trim() : undefined);
    } catch (reason) {
      setError(String(reason));
      setWorking(false);
    }
  }

  return <dialog ref={dialog} className="dialog new-dialog" onCancel={event => { event.preventDefault(); if (!working) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void go(!!title.trim()); }}>
      <h2>Speichern</h2>
      <p className="muted">Nur speichern, oder den Stand von «{project}» zusätzlich als Version {version} festhalten? Zu einer Version kannst du später zurückgehen.</p>
      <label className="field"><span className="field-label">Titel der neuen Version</span>
        <input maxLength={500} placeholder="z. B. Taster entprellt" value={title} disabled={working} onChange={event => setTitle(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void go(!!title.trim()); } }} />
        <span className="muted">Enter ohne Titel speichert normal, mit Titel als neue Version.</span></label>
      {error && <p role="alert" className="callout danger">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="ghost" disabled={working} onClick={close}>Abbrechen</button>
        <button type="button" onClick={() => void go(true)} disabled={working || !title.trim()} title={title.trim() ? undefined : "Gib zuerst einen Titel ein"}>
          <Icon name="tag" size={15} />Als Version {version} speichern</button>
        <button type="button" className="primary" disabled={working} onClick={() => void go(false)}><Icon name="save" size={15} />Nur speichern</button>
      </div>
    </form>
  </dialog>;
}
