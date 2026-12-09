// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask } from "../dialogs";
import { useEffect, useState } from "react";
import boards from "../boards.json";
import type { SerialPort } from "../devices";
import { kilobytes, memoryUse } from "../memory";
import { MemoryBar } from "../ui/MemoryBar";

export type BuildInfo = {
  id: string; built_at: number; sketch: string; fqbn: string; platform_version: string | null; profile: string;
  libraries: Record<string, string>; artifacts: { file: string; bytes: number }[]; uploaded: boolean;
};
type Details = { log: string; partitions: { label: string; kind: string; offset: number; size: number }[] };

export function boardName(fqbn: string) {
  if (fqbn.startsWith("esp-idf:")) return `ESP-IDF · ${fqbn.slice(8)}`;
  const own = fqbn.split(":").slice(0, 3).join(":");
  return (boards.find(board => board.fqbn === fqbn) ?? boards.find(board => board.fqbn.split(":").slice(0, 3).join(":") === own))?.name ?? own;
}

/** All kept builds: what is in them, and flashing one of them again. */
export function BuildsPage({ sketchPath, busy, run, flashReason, flash, port }: {
  sketchPath?: string; busy: boolean; run(action: () => Promise<void>): void;
  /** Why nothing can be flashed right now. */
  flashReason?: string; port?: SerialPort; flash(build: BuildInfo, name: string): Promise<void>;
}) {
  const [builds, setBuilds] = useState<BuildInfo[]>();
  const [onlyOpen, setOnlyOpen] = useState(!!sketchPath);
  const [details, setDetails] = useState<Record<string, Details>>({});
  const [error, setError] = useState("");
  const load = () => invoke<BuildInfo[]>("list_builds").then(list => setBuilds(list ?? []), reason => setError(String(reason)));
  useEffect(() => { void load(); }, []);
  const same = (path: string) => path.toLowerCase() === sketchPath?.toLowerCase();
  const shown = (builds ?? []).filter(build => !onlyOpen || !sketchPath || same(build.sketch));
  return <div className="page">
    <header className="page-head">
      <h1>Builds</h1>
      <p>Jeder erfolgreiche Build wird aufbewahrt. Du kannst eine ältere Firmware ohne neues Kompilieren wieder hochladen.</p>
    </header>
    <section className="card">
      <div className="pin-tools">
        {sketchPath && <label><input type="checkbox" checked={onlyOpen} onChange={event => setOnlyOpen(event.target.checked)} /> Nur vom offenen Sketch</label>}
        <button className="ghost" onClick={() => void load()}>Neu laden</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {builds && !shown.length && <p className="muted">Noch keine Builds vorhanden.</p>}
      {shown.map(build => {
        const name = build.sketch.split(/[\\/]/).at(-1)!.replace(/\.ino$/, "");
        const detail = details[build.id];
        const use = detail && memoryUse(detail.log);
        const firmware = build.artifacts.find(artifact => /\.ino\.bin$/.test(artifact.file)) ?? build.artifacts.find(artifact => /\.(hex|bin)$/.test(artifact.file) && !/bootloader|partitions/.test(artifact.file));
        return <div className="board-row board-row-stack" key={build.id}>
          <div className="board-row-main">
            <div>
              <strong>{name}</strong> {build.uploaded && <span className="chip">Zuletzt hochgeladen</span>} {build.profile && <span className="chip chip-muted">{build.profile}</span>}
              <p className="muted">{new Date(build.built_at * 1000).toLocaleString("de-CH")} · {boardName(build.fqbn)}{build.platform_version ? ` · Paket ${build.platform_version}` : ""}{firmware ? ` · ${kilobytes(firmware.bytes)}` : ""}</p>
            </div>
            <div className="pin-tools">
              <button className="ghost" aria-expanded={!!detail} onClick={() => detail ? setDetails(({ [build.id]: _closed, ...rest }) => rest)
                : void invoke<Details>("build_details", { id: build.id }).then(next => setDetails(current => ({ ...current, [build.id]: next })), reason => setError(String(reason)))}>{detail ? "Weniger" : "Details"}</button>
              <button className="ghost" onClick={() => void invoke("reveal_build", { id: build.id }).catch(reason => setError(String(reason)))}>Ordner</button>
              <button disabled={busy || !!flashReason} title={flashReason} onClick={() => run(() => flash(build, name))}>Hochladen</button>
            </div>
          </div>
          {detail && <div>
            <MemoryBar label="Programm (Flash)" memory={use?.flash} />
            <MemoryBar label="Variablen (RAM)" memory={use?.ram} />
            {detail.partitions.length > 0 && <table className="data-table"><thead><tr><th>Partition</th><th>Art</th><th>Start</th><th>Grösse</th></tr></thead>
              <tbody>{detail.partitions.map(part => <tr key={part.label}><td>{part.label}</td><td>{part.kind === "app" ? "Programm" : "Daten"}</td><td>0x{part.offset.toString(16).toUpperCase()}</td><td>{kilobytes(part.size)}</td></tr>)}</tbody></table>}
            {build.fqbn.startsWith("esp32:") && <p><button disabled={busy || !!flashReason} title={flashReason ?? "Für Boards mit JTAG, zum Beispiel ESP32-S3 über den eingebauten USB-Anschluss"} onClick={() => run(async () => {
              if (!await ask("Der Debugger hält das Programm auf dem ESP an und öffnet ein eigenes Fenster (GDB). Auf dem ESP muss genau dieser Build laufen. Starten?", "Debugger")) return;
              try { await invoke("debug_archived_build", { id: build.id, port }); } catch (reason) { setError(String(reason)); }
            })}>Debugger starten (JTAG)</button></p>}
            <p className="muted library-location">{build.sketch}<br />{build.fqbn}{Object.entries(build.libraries).map(([library, version]) => ` · ${library} ${version}`)}</p>
          </div>}
        </div>;
      })}
    </section>
  </div>;
}
