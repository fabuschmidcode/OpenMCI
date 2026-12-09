// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask } from "../dialogs";
import { useState } from "react";
import boards from "../boards.json";
import { layoutFor } from "../board-pins";
import { coreOf, type BoardProfile, type ProjectSettings, type ToolVersions } from "../project";
import { Icon } from "../ui/icons";

type Props = {
  board: BoardProfile;
  settings: ProjectSettings;
  sketchOpen: boolean;
  busy: boolean;
  choose(id: string): void;
  persist(next: ProjectSettings): Promise<void>;
  run(action: () => Promise<void>): void;
  setStatus(text: string): void;
  openSetup(): void;
};

/** Board choice for the open sketch and the Arduino tool versions it is bound to. */
export function BoardsPage({ board, settings, sketchOpen, busy, choose, persist, run, setStatus, openSetup }: Props) {
  const [query, setQuery] = useState("");
  const [platformVersions, setPlatformVersions] = useState<Record<string, string | null>>({});
  const core = coreOf(board.fqbn);
  const platformVersion = platformVersions[core];
  const pinnedTools = settings.arduinoTools[core];
  const wanted = query.trim().toLowerCase();

  return <div className="page">
    <header className="page-head">
      <h1>Boards</h1>
      <p>Das Board bestimmt, wofür der Sketch kompiliert wird. Aktiv: <strong>{board.name}</strong></p>
    </header>
    <section className="card">
      <input className="board-search" aria-label="Board suchen" placeholder="Board suchen" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="board-grid">
        {boards.filter(profile => `${profile.name} ${profile.details}`.toLowerCase().includes(wanted)).map(profile => <div className="board-row" key={profile.id} data-active={profile.id === board.id}>
          <div><strong>{profile.name}</strong><p className="muted">{profile.details}</p>
            {layoutFor(profile.id) && <p className="chip-row"><span className="chip"><Icon name="pins" size={12} />Pin-Grafik</span></p>}</div>
          <button className={profile.id === board.id ? "ghost" : undefined} disabled={busy || !sketchOpen || profile.id === board.id}
            onClick={() => choose(profile.id)}>{profile.id === board.id ? "Aktiv" : "Wählen"}</button>
        </div>)}
      </div>
      {!sketchOpen && <p className="muted">Öffne einen Sketch, um ein Board zuzuweisen.</p>}
    </section>
    <section className="card">
      <div className="card-head"><h2>{core === "arduino:avr" ? "Arduino-AVR-Paket" : "Arduino-ESP32-Paket"}</h2></div>
      <p className="muted">{platformVersion === undefined ? "Installierten Stand abfragen." : platformVersion ? `Installiert · ${platformVersion}` : "Paket nicht installiert."}</p>
      <div className="pin-tools">
        <button disabled={busy || !board.id} onClick={() => run(async () => {
          const version = await invoke<string | null>("board_core_version", { board: board.id });
          setPlatformVersions(current => ({ ...current, [core]: version }));
        })}>Paket prüfen</button>
        <button disabled={busy} onClick={() => openSetup()}>Werkzeuge einrichten</button>
      </div>
      {sketchOpen && board.id && <>
        <h3>Werkzeugversionen für diesen Sketch</h3>
        <p className="muted">{pinnedTools
          ? `Gebunden · Arduino CLI ${pinnedTools.cli} · Boardpaket ${pinnedTools.core}`
          : "Der Sketch verwendet die installierten Versionen."}</p>
        <div className="pin-tools">
          <button disabled={busy} onClick={() => run(async () => {
            const tools = await invoke<ToolVersions>("arduino_tool_versions", { board: board.id });
            if (pinnedTools && (pinnedTools.cli !== tools.cli || pinnedTools.core !== tools.core) &&
              !await ask(`Werkzeugbindung auf Arduino CLI ${tools.cli} und Boardpaket ${tools.core} ändern?`, "Werkzeugbindung aktualisieren")) return;
            await persist({ ...settings, arduinoTools: { ...settings.arduinoTools, [core]: tools } });
            setPlatformVersions(current => ({ ...current, [core]: tools.core }));
            setStatus("Werkzeugversionen gespeichert");
          })}>{pinnedTools ? "Bindung aktualisieren" : "Installierte Versionen festlegen"}</button>
          {pinnedTools && <button disabled={busy} onClick={() => run(async () => {
            if (!await ask("Die installierten Werkzeugversionen für dieses Projekt wieder freigeben?", "Werkzeugbindung lösen")) return;
            const arduinoTools = { ...settings.arduinoTools };
            delete arduinoTools[core];
            await persist({ ...settings, arduinoTools });
            setStatus("Werkzeugbindung gelöst");
          })}>Bindung lösen</button>}
        </div>
      </>}
    </section>
  </div>;
}
