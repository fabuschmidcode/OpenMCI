// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { Icon } from "./icons";

export type SourceFile = { name: string; path: string; main: boolean };

/** Source files of the open sketch, with a field to add one. */
export function FilesPanel({ files, active, busy, open, create }: {
  files: SourceFile[]; active: string; busy: boolean; open(path: string): void; create(name: string): Promise<void>;
}) {
  const [name, setName] = useState("");
  return <section className="files-panel" aria-label="Dateien im Sketch">
    <h2>Dateien</h2>
    {files.map(file => <button key={file.path} className="file-row" disabled={busy} aria-pressed={file.path === active} title={file.path}
      onClick={() => open(file.path)}><Icon name={file.main ? "pins" : "code"} size={13} />{file.name}</button>)}
    <form className="file-new" onSubmit={event => {
      event.preventDefault();
      if (name.trim()) void create(name.trim()).then(() => setName(""));
    }}>
      <input aria-label="Neue Datei" placeholder="neu.h" value={name} maxLength={64} disabled={busy} onChange={event => setName(event.target.value)} />
      <button disabled={busy || !name.trim()} title="Datei anlegen" aria-label="Datei anlegen"><Icon name="newFile" size={14} /></button>
    </form>
  </section>;
}
