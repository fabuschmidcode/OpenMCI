// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { save } from "./dialogs";
import { useEffect, useRef, useState } from "react";
import type { Device } from "./devices";
import { buildLabel, tapes, type LabelFields, type TapeWidth } from "./label";

/** Renders the SVG label into PNG bytes through an off-screen canvas. */
async function svgToPng(svg: string, width: number, height: number) {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Das Etikett konnte nicht gezeichnet werden.");
  context.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Das PNG konnte nicht erzeugt werden.");
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

export function LabelDialog({ device, role, close, run }: {
  device: Device;
  /** Suggested project and role, e.g. "ESP-Now Fernsteuerung · Sender". */
  role: string;
  close: () => void;
  run: (action: () => Promise<void>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tape, setTape] = useState<TapeWidth>(12);
  const [roleText, setRoleText] = useState(role);
  const [fields, setFields] = useState<LabelFields>({ role: true, id: true, mac: true });
  const [message, setMessage] = useState("");
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  const label = buildLabel({ name: device.name, id: device.id, role: roleText, mac: device.stationMac || device.baseMac }, tape, fields);
  const preview = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}`;
  const toggle = (key: keyof LabelFields) => setFields(current => ({ ...current, [key]: !current[key] }));

  return <dialog ref={dialog} className="label-dialog" onCancel={event => { event.preventDefault(); close(); }}>
    <h2>Etikett für «{device.name}»</h2>
    <div className="label-preview"><img src={preview} width={label.width} height={label.height} alt={label.lines.join(", ")} /></div>
    <p className="label-hint">{label.width} × {label.height} Pixel bei 180 dpi · ca. {Math.round(label.width / 180 * 25.4)} mm lang</p>
    <div className="pin-tools">
      <label>Bandbreite <select value={tape} onChange={event => setTape(Number(event.target.value) as TapeWidth)}>
        {tapes.map(width => <option key={width} value={width}>{width} mm</option>)}
      </select></label>
      <label>Projekt / Rolle <input className="board-search" maxLength={60} value={roleText} onChange={event => setRoleText(event.target.value)} /></label>
    </div>
    <div className="pin-tools">
      <label><input type="checkbox" checked={fields.role} onChange={() => toggle("role")} /> Projekt / Rolle</label>
      <label><input type="checkbox" checked={fields.id} onChange={() => toggle("id")} /> Geräte-ID</label>
      <label><input type="checkbox" checked={fields.mac} onChange={() => toggle("mac")} /> MAC (letzte 3 Bytes)</label>
    </div>
    {message && <p role="status">{message}</p>}
    <div className="pin-tools">
      <button className="primary" onClick={() => run(async () => {
        const path = await save({ title: "Etikett als PNG speichern", defaultPath: `Etikett_${(device.id || device.name).replace(/[^\w-]+/g, "_")}.png`,
          filters: [{ name: "PNG-Bild", extensions: ["png"] }] });
        if (typeof path !== "string") return;
        await invoke("save_png", { path, bytes: await svgToPng(label.svg, label.width, label.height) });
        setMessage(`Gespeichert: ${path}. Öffne es im P-touch Editor und drucke mit ${tape} mm Band.`);
      })}>Als PNG speichern</button>
      <button onClick={close}>Schliessen</button>
    </div>
  </dialog>;
}
