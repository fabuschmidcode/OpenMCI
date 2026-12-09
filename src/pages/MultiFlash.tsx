// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask } from "../dialogs";
import { useRef, useState } from "react";
import boards from "../boards.json";
import { deviceCaption } from "../device-target";
import type { Device, SerialPort } from "../devices";
import { buildLanes, planFlash, portBeforeUpload, type FlashRow, type FlashTarget } from "../multiflash";
import { buildOutput, type BuildResult } from "../project";

type Outcome = { state: "wait" | "run" | "ok" | "fail" | "skip"; text: string };
const tones: Record<Outcome["state"], string> = { wait: "muted", run: "warn", ok: "ok", fail: "danger", skip: "muted" };

export type MultiFlashProps = {
  ports: SerialPort[];
  devices: Device[];
  /** uid of the registered device on a port, given the full port list it was read with. */
  uidOn(port: SerialPort, all: SerialPort[]): string | undefined;
  busy: boolean;
  /** Why nothing may be flashed right now, e.g. an open serial connection. */
  uploadBlocked?: string;
  run(action: () => Promise<void>): void;
  /** Saves the open sketch if it is one of the given paths. */
  saveOpen(paths: string[]): Promise<void>;
  /** Shows the combined build output and a status line. */
  report(log: string, status: string): void;
};

/** Builds or flashes all firmware targets of a project, one after the other. */
export function MultiFlash({ targets, ports, devices, uidOn, busy, uploadBlocked, run, saveOpen, report }: MultiFlashProps & { targets: FlashTarget[] }) {
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState(false);
  const [parallel, setParallel] = useState(2);
  const stop = useRef(false);
  const addresses = ports.map(port => port.address);
  const uidAt = (all: SerialPort[]) => (address: string) => {
    const port = all.find(entry => entry.address === address);
    return port ? uidOn(port, all) : undefined;
  };
  const rows = planFlash(targets, chosen, addresses, uidAt(ports), true);
  const buildable = rows.filter(row => row.target.board);
  const flashable = rows.filter(row => !row.blocker);
  const deviceName = (uid: string | null | undefined) => deviceCaption(devices.find(device => device.uid === uid));

  async function start(upload: boolean) {
    const todo = upload ? flashable : buildable;
    if (upload && !await ask(
      `Die Firmware auf ${todo.length} ${todo.length === 1 ? "Gerät" : "Geräten"} überschreiben?\n\n${todo.map(row =>
        `${row.target.name} → ${deviceName(uidAt(ports)(row.address)) || "nicht registriertes Gerät"} (${row.address})`).join("\n")}`,
      { title: "Alle Sketches hochladen", kind: "warning", okLabel: "Hochladen", cancelLabel: "Abbrechen" })) return;
    await saveOpen(todo.map(row => row.target.path));
    stop.current = false;
    setRunning(true);
    const results: Record<string, Outcome> = Object.fromEntries(todo.map(row => [row.target.path, { state: "wait", text: "Wartet" }]));
    const set = (path: string, outcome: Outcome) => { results[path] = outcome; setOutcomes({ ...results }); };
    setOutcomes(results);
    let log = "";
    try {
      const build = async (row: FlashRow) => {
        const { path, name, board } = row.target;
        if (stop.current) { set(path, { state: "skip", text: "Abgebrochen" }); return; }
        set(path, { state: "run", text: upload ? "Wird kompiliert und hochgeladen" : "Wird kompiliert" });
        let text: string;
        let success = false;
        try {
          let port: SerialPort | undefined;
          if (upload) {
            // The ports are read again: an ESP may have moved to another COM port meanwhile.
            const fresh = await invoke<SerialPort[]>("list_ports");
            const address = portBeforeUpload(row, fresh.map(entry => entry.address), uidAt(fresh));
            port = fresh.find(entry => entry.address === address);
            if (!port) throw new Error("Das Gerät ist nicht mehr eindeutig angeschlossen.");
          }
          const result = upload
            ? await invoke<BuildResult>("upload_sketch", { path, port, board, originalPort: null })
            : await invoke<BuildResult>("compile_sketch", { path, board });
          success = result.success;
          text = buildOutput(result);
          set(path, success
            ? { state: "ok", text: upload ? `Hochgeladen auf ${port?.address}` : "Kompiliert" }
            : { state: "fail", text: "Fehlgeschlagen, siehe Ausgabe" });
        } catch (error) {
          text = String(error);
          set(path, { state: "fail", text });
        }
        log += `${log ? "\n\n" : ""}===== ${name}: ${success ? "erfolgreich" : "FEHLGESCHLAGEN"} =====\n${text}`;
        report(log, `${name}: ${success ? "erfolgreich" : "fehlgeschlagen"}`);
      };
      const lanes = buildLanes(todo, upload ? 1 : parallel);
      await Promise.all(lanes.map(async lane => {
        for (const row of lane) await build(row);
      }));
    } finally {
      setRunning(false);
    }
    const done = Object.values(results);
    const good = done.filter(outcome => outcome.state === "ok").length;
    report(log, `${upload ? "Hochladen" : "Kompilieren"} aller Sketches: ${good} von ${done.length} erfolgreich`);
  }

  if (!targets.length) return null;
  return <>
    <h3>Alle Sketches auf einmal</h3>
    <p className="muted">Baut alle Sketches. Sketches für dasselbe Board laufen nacheinander. Beim Hochladen findet OpenMCI den Port über den zugeordneten ESP selbst. Du kannst ihn pro Sketch von Hand ändern.</p>
    {rows.map(row => {
      const { target } = row;
      const outcome = outcomes[target.path];
      return <div className="board-row multi-row" key={target.path}>
        <div>
          <strong>{target.name}</strong>
          <p className="muted">{boards.find(profile => profile.id === target.board)?.name ?? "Kein Board"} · {target.device ? deviceName(target.device) || "Unbekanntes Gerät" : "Kein fester ESP"}</p>
        </div>
        <select aria-label={`Port für ${target.name}`} disabled={busy || !ports.length} value={row.auto ? "" : row.address}
          onChange={event => setChosen(current => ({ ...current, [target.path]: event.target.value }))}>
          <option value="">{row.auto ? `Automatisch · ${row.address}` : target.device ? "Automatisch · nicht gefunden" : "Port wählen"}</option>
          {ports.map(port => {
            const name = deviceName(uidOn(port, ports));
            return <option key={port.address} value={port.address}>{name ? `${port.address} · ${name}` : port.address}</option>;
          })}
        </select>
        <div className="esp-state" role="status" data-tone={outcome ? tones[outcome.state] : row.blocker ? "warn" : "ok"}>
          {outcome?.state === "run" ? <span className="spinner" aria-hidden="true" /> : <span className="status-dot" aria-hidden="true" />}
          {outcome?.text ?? (row.blocker || "Bereit")}
        </div>
      </div>;
    })}
    <div className="pin-tools">
      <button disabled={busy || !buildable.length} onClick={() => run(() => start(false))}>Alle kompilieren ({buildable.length})</button>
      <button className="primary" disabled={busy || !flashable.length || !!uploadBlocked}
        title={uploadBlocked ?? (flashable.length < rows.length ? "Sketches mit einem Hinweis werden übersprungen" : undefined)}
        onClick={() => run(() => start(true))}>Alle hochladen ({flashable.length} von {rows.length})</button>
      <label title="Mehr Builds gleichzeitig sind schneller, brauchen aber mehr Arbeitsspeicher">Gleichzeitig <select value={parallel} disabled={busy} onChange={event => setParallel(Number(event.target.value))}>
        {[1, 2, 3].map(amount => <option key={amount} value={amount}>{amount} {amount === 1 ? "Build" : "Builds"}</option>)}
      </select></label>
      {running && <button className="danger" onClick={() => { stop.current = true; }}>Nach diesem Sketch abbrechen</button>}
    </div>
  </>;
}
