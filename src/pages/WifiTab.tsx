// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import type { Generator } from "../generator";
import { hasTasks } from "../generator";
import { secretsFile, validAddress } from "../ota";
import type { BoardProfile } from "../project";

const addressKey = (path: string) => `core-studio.wifi-address.${path.toLowerCase()}`;

/** Update over Wi-Fi: switch it on, enter the password and send a program. */
export function WifiTab({ generator, set, board, busy, path, run, setStatus, openSecrets, upload, uploadReason }: {
  generator: Generator; set(next: Partial<Generator>): void; board: BoardProfile; busy: boolean;
  /** Main file of the sketch. */
  path: string;
  run(action: () => Promise<void>): void; setStatus(text: string): void;
  openSecrets(file: string): Promise<void>; upload(address: string): Promise<void>;
  /** Why nothing can be sent right now. */
  uploadReason?: string;
}) {
  const [address, setAddress] = useState(() => localStorage.getItem(addressKey(path)) ?? "");
  const [found, setFound] = useState<{ address: string; name: string }[]>();
  const possible = hasTasks(board.fqbn);
  function choose(next: string) {
    setAddress(next);
    localStorage.setItem(addressKey(path), next);
  }
  return <section className="card">
    <div className="card-head"><h2>Update über WLAN</h2></div>
    <p className="muted">Damit lädst du neue Programme ohne Kabel auf den ESP. Er muss im selben WLAN sein wie dieser PC.</p>
    <label className="setup-choice"><input type="checkbox" checked={generator.ota} disabled={busy || !possible} onChange={event => set({ ota: event.target.checked })} /> Dieses Programm nimmt Updates über WLAN an</label>
    {!possible && <p className="muted">Das geht nur mit ESP32-Boards.</p>}
    {generator.ota && <ol className="steps">
      <li>
        <strong>WLAN eintragen.</strong> Name und Passwort kommen in die Datei «{secretsFile}». Sie bleibt auf deinem PC und wird nie mit Git veröffentlicht.
        <div className="pin-tools"><button disabled={busy} onClick={() => run(async () => openSecrets(await invoke<string>("prepare_wifi_update", { path })))}>{secretsFile} öffnen</button></div>
      </li>
      <li><strong>Einmal über USB hochladen.</strong> Danach kann der ESP Updates empfangen.</li>
      <li>
        <strong>Ab dann ohne Kabel.</strong> Die Adresse steht nach dem Start im seriellen Monitor.
        <div className="pin-tools">
          <input aria-label="Adresse des ESP" placeholder="z. B. 192.168.1.50" list="wifi-boards" value={address} disabled={busy} onChange={event => choose(event.target.value.trim())} />
          <datalist id="wifi-boards">{found?.map(entry => <option key={entry.address} value={entry.address}>{entry.name}</option>)}</datalist>
          <button disabled={busy} onClick={() => run(async () => {
            setStatus("ESP werden im WLAN gesucht …");
            const boards = await invoke<{ address: string; name: string }[]>("find_wifi_boards");
            setFound(boards);
            if (boards.length === 1 && !address) choose(boards[0].address);
            setStatus(boards.length ? `${boards.length} ESP im WLAN gefunden` : "Kein ESP im WLAN gefunden");
          })}>Im WLAN suchen</button>
          <button className="primary" disabled={busy || !validAddress(address) || !!uploadReason} title={uploadReason} onClick={() => run(() => upload(address))}>Über WLAN hochladen</button>
        </div>
        {found?.map(entry => <p key={entry.address}><button className="ghost" disabled={busy} onClick={() => choose(entry.address)}>{entry.name} · {entry.address}</button></p>)}
        <p className="muted">Windows fragt beim ersten Mal, ob «espota» ins Netz darf. Erlaube es nur für private Netze.</p>
      </li>
    </ol>}
  </section>;
}
