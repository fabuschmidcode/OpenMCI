// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { chosenInstall, idfChips, type IdfInstall } from "./idf";

/** Bar above the editor of an ESP-IDF project: chip, wished IDF version and what is installed. */
export function IdfPanel({ chip, version, installs, disabled, change }: {
  chip: string; version: string; installs?: IdfInstall[]; disabled: boolean;
  change: (next: { idfChip: string; idfVersion: string }) => void;
}) {
  const used = installs && chosenInstall(version, installs);
  return <div className="idf-panel" aria-label="ESP-IDF-Einstellungen">
    <span className="chip">ESP-IDF</span>
    <label>Chip <select value={chip} disabled={disabled} onChange={event => change({ idfChip: event.target.value, idfVersion: version })}>
      {!chip && <option value="">wählen …</option>}
      {idfChips.map(entry => <option key={entry} value={entry}>{entry}</option>)}
    </select></label>
    <label>Version <input value={version} placeholder="neueste" size={8} disabled={disabled}
      onChange={event => change({ idfChip: chip, idfVersion: event.target.value })} /></label>
    <span className="idf-status" role="status">
      {!installs ? "Suche Installationen …"
        : !installs.length ? "ESP-IDF ist nicht installiert. Installiere es mit dem Espressif-Installer (C:\Espressif) oder setze CORE_STUDIO_IDF_ROOT."
        : used ? `Baut mit ESP-IDF ${used.version}` + (installs.length > 1 ? ` · installiert: ${installs.map(entry => entry.version).join(", ")}` : "")
        : `Version ${version.trim()} fehlt · installiert: ${installs.map(entry => entry.version).join(", ")}`}
    </span>
  </div>;
}
