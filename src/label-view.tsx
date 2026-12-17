// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { save } from "./dialogs";
import { useEffect, useRef, useState } from "react";
import type { Device } from "./devices";
import { boardLength, buildLabel, dpi, maxLength, minLength, tapes, type LabelFields, type TapeWidth } from "./label";
import { layoutFor } from "./board-pins";

const tapeKey = "core-studio.label.tape";
const printerKey = "core-studio.label.printer";
/** What a tape printer cannot print at both ends together, in mm. */
const printMargin = 4;

function savedTape(): TapeWidth {
  const saved = Number(localStorage.getItem(tapeKey));
  return tapes.find(width => width === saved) ?? 12;
}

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
  const [tape, setTape] = useState<TapeWidth>(savedTape);
  const automatic = boardLength(layoutFor(device.board)?.style);
  // Empty means: as long as the board allows, or as long as the text needs.
  const [lengthText, setLengthText] = useState("");
  const [printers, setPrinters] = useState<string[]>([]);
  const [printer, setPrinter] = useState("");
  useEffect(() => {
    let current = true;
    invoke<string[] | null>("list_printers").then(listed => {
      if (!current) return;
      const found = listed ?? [];
      setPrinters(found);
      const saved = localStorage.getItem(printerKey);
      setPrinter(found.find(name => name === saved) ?? found.find(name => /P-touch|PT-|Brother/i.test(name)) ?? "");
    }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  const typed = Number(lengthText.replace(",", "."));
  const length = lengthText.trim() && Number.isFinite(typed) ? Math.max(minLength, Math.min(maxLength, typed)) : automatic;
  const [roleText, setRoleText] = useState(role);
  const [fields, setFields] = useState<LabelFields>({ role: true, id: true, mac: true, shortOnly: false });
  const [message, setMessage] = useState("");
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  const label = buildLabel({ name: device.name, id: device.id, role: roleText, mac: device.stationMac || device.baseMac, short: device.short }, tape, fields,
    length ? Math.max(length - printMargin, minLength - printMargin) : 0);
  const total = Math.round(label.width / dpi * 25.4 + printMargin);
  const preview = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}`;
  const onlyShort = !!fields.shortOnly && !!device.short;
  const toggle = (key: keyof LabelFields) => setFields(current => ({ ...current, [key]: !current[key] }));

  return <dialog ref={dialog} className="label-dialog" onCancel={event => { event.preventDefault(); close(); }}>
    <h2>Etikett für «{device.name}»</h2>
    <div className="label-preview"><img src={preview} width={label.width} height={label.height} alt={label.lines.join(", ")} /></div>
    <p className="label-hint">{label.width} × {label.height} Pixel bei 180 dpi · ca. {total} mm lang mit Rand</p>
    <div className="pin-tools">
      <label>Bandbreite <select value={tape} onChange={event => {
        const next = Number(event.target.value) as TapeWidth;
        setTape(next);
        localStorage.setItem(tapeKey, String(next));
      }}>
        {tapes.map(width => <option key={width} value={width}>{width} mm</option>)}
      </select></label>
      <label>Länge höchstens (mm) <input className="label-length" type="number" min={minLength} max={maxLength} step={1} value={lengthText}
        placeholder={automatic ? `${automatic} (automatisch)` : "frei"} onChange={event => setLengthText(event.target.value)} /></label>
      <label>Projekt / Rolle <input className="board-search" maxLength={60} value={roleText} onChange={event => setRoleText(event.target.value)} /></label>
    </div>
    <div className="pin-tools">
      <label title={device.short ? undefined : "Trage zuerst beim Gerät ein Kürzel ein."}><input type="checkbox" disabled={!device.short} checked={!!fields.shortOnly} onChange={() => toggle("shortOnly")} /> Nur Kürzel{device.short ? ` «${device.short}»` : ""}</label>
      <label><input type="checkbox" disabled={onlyShort} checked={fields.role} onChange={() => toggle("role")} /> Projekt / Rolle</label>
      <label><input type="checkbox" disabled={onlyShort} checked={fields.id} onChange={() => toggle("id")} /> Geräte-ID</label>
      <label><input type="checkbox" disabled={onlyShort} checked={fields.mac} onChange={() => toggle("mac")} /> MAC (letzte 3 Bytes)</label>
    </div>
    {message && <p role="status">{message}</p>}
    <div className="pin-tools">
      <button onClick={() => run(async () => {
        const path = await save({ title: "Etikett als PNG speichern", defaultPath: `Etikett_${(device.id || device.name).replace(/[^\w-]+/g, "_")}.png`,
          filters: [{ name: "PNG-Bild", extensions: ["png"] }] });
        if (typeof path !== "string") return;
        await invoke("save_png", { path, bytes: await svgToPng(label.svg, label.width, label.height) });
        setMessage(`Gespeichert: ${path}. Öffne es im P-touch Editor und drucke mit ${tape} mm Band.`);
      })}>Als PNG speichern</button>
      {printers.length > 0 && <>
        <label>Drucker <select value={printer} onChange={event => { setPrinter(event.target.value); localStorage.setItem(printerKey, event.target.value); }}>
          <option value="">Drucker wählen</option>
          {printers.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <button className="primary" disabled={!printer} onClick={() => run(async () => {
          setMessage("Etikett wird gedruckt …");
          try {
            await invoke("print_label", { printer, tape, bytes: await svgToPng(label.svg, label.width, label.height) });
            setMessage(`An «${printer}» gesendet. Im Drucker muss ${tape} mm Band liegen.`);
          } catch (error) {
            setMessage(String(error));
          }
        })}>Drucken</button>
      </>}
      <button onClick={close}>Schliessen</button>
    </div>
  </dialog>;
}
