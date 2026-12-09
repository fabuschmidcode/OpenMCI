// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { layoutFor, pinLabel, type Pins } from "../board-pins";
import type { Generator } from "../generator";
import type { IncludeFinding, LibraryOption } from "../include-installer";
import { newPart, partLibraries, partTypes, pinFits, takenPins, type PartEntry } from "../parts";
import type { BoardProfile, BuildResult } from "../project";

const groups = [...new Set(Object.values(partTypes).map(type => type.group))];

/** Installs what the parts need and this PC does not have yet. Returns the names. */
async function installLibraries(parts: PartEntry[], path: string, board: string, say: (text: string) => void): Promise<string[]> {
  const headersOf = (part: PartEntry) => (partTypes[part.type].includes ?? []).map(include => include.slice(1, -1));
  const headers = [...new Set(parts.flatMap(headersOf))];
  if (!headers.length) return [];
  const findings = await invoke<IncludeFinding[]>("resolve_sketch_includes", { path, board, headers, autoHeaders: [] });
  const missing = new Set(findings.filter(finding => finding.status !== "available").map(finding => finding.header));
  const wanted = partLibraries(parts.filter(part => headersOf(part).some(header => missing.has(header))));
  for (const name of wanted) {
    say(`«${name}» wird installiert …`);
    const version = (await invoke<LibraryOption[]>("search_libraries", { query: name })).find(entry => entry.name === name)?.versions[0];
    if (!version) throw new Error(`«${name}» steht nicht im Bibliothekskatalog. Aktualisiere ihn unter «Bibliotheken».`);
    const result = await invoke<BuildResult>("install_catalogue_library", { name, version });
    if (!result.success) throw new Error(result.stderr || `«${name}» liess sich nicht installieren.`);
  }
  return wanted;
}

/** Sensors, displays and motors from the catalogue. */
export function PartsTab({ generator, set, board, pins, busy, path, run, setStatus }: {
  generator: Generator; set(next: Partial<Generator>): void; board: BoardProfile; pins: Pins; busy: boolean;
  /** Main file of the sketch. */
  path: string;
  run(action: () => Promise<void>): void; setStatus(text: string): void;
}) {
  const { parts } = generator;
  const layout = layoutFor(board.id);
  const libraries = partLibraries(parts);
  const update = (index: number, next: PartEntry | undefined) => set({ parts: parts.flatMap((part, at) => at === index ? next ? [next] : [] : [part]) });

  function add(type: string) {
    const taken = new Set([...parts, ...generator.interfaces, ...generator.tasks, ...generator.resources].map(entry => entry.name));
    const basis = { led: "lampe", dimmer: "lampe", pixels: "streifen", relay: "relais", servo: "servo", motor: "motor", buzzer: "summer", button: "taster", analog: "sensor", motion: "melder",
      dht: "klima", ds18b20: "thermometer", bme280: "wetter", ultrasonic: "abstand", oled: "anzeige", lcd: "anzeige" }[type] ?? type;
    let name = basis;
    for (let number = 2; taken.has(name); number++) name = `${basis}${number}`;
    const part = newPart(type, name);
    // Further I2C parts hang on the same two wires.
    const bus = parts.find(other => "sda" in other.pins && "scl" in other.pins)?.pins;
    if (bus && partTypes[type].signals.some(signal => signal.need === "sda")) part.pins = { sda: bus.sda, scl: bus.scl };
    // Proposes free pins; ones with a warning come last.
    for (const signal of partTypes[type].signals) {
      if (part.pins[signal.key] !== undefined || !layout) continue;
      const taken = takenPins(generator, [...parts, part], pins, parts.length, signal.need);
      const free = layout.editable.filter(pin => pinFits(board.id, pin, signal.need) && !taken.has(pin) && !Object.values(part.pins).includes(pin));
      const pin = free.find(pin => !layout.notes[pin]) ?? free[0];
      if (pin !== undefined) part.pins = { ...part.pins, [signal.key]: pin };
    }
    set({ parts: [...parts, part] });
  }

  function pinField(part: PartEntry, index: number, signal: (typeof partTypes)[string]["signals"][number]) {
    const value = part.pins[signal.key];
    const change = (pin: number) => {
      const { [signal.key]: _old, ...rest } = part.pins;
      update(index, { ...part, pins: Number.isInteger(pin) ? { ...rest, [signal.key]: pin } : rest });
    };
    if (!layout) return <label key={signal.key}>{signal.label} (Pin-Nummer) <input type="number" min={0} max={99} value={value ?? ""} disabled={busy} onChange={event => change(event.target.valueAsNumber)} /></label>;
    const taken = takenPins(generator, parts, pins, index, signal.need);
    const own = new Set(Object.entries(part.pins).filter(([key]) => key !== signal.key).map(([, pin]) => pin));
    const list = layout.editable.filter(pin => pin === value || pinFits(board.id, pin, signal.need));
    return <label key={signal.key}>{signal.label} <select value={value ?? ""} disabled={busy} onChange={event => change(event.target.value === "" ? NaN : Number(event.target.value))}>
      <option value="">Pin wählen</option>
      {list.map(pin => { const blocked = pin !== value && (taken.has(pin) || own.has(pin)); return <option key={pin} value={pin} disabled={blocked}>{pinLabel(layout, pin)}{blocked ? " (belegt)" : ""}</option>; })}
    </select></label>;
  }

  return <section className="card">
    <div className="card-head"><h2>Bauteile</h2>
      {libraries.length > 0 && <button disabled={busy} title={libraries.join(", ")} onClick={() => run(async () => {
        const installed = await installLibraries(parts, path, board.id, setStatus);
        setStatus(installed.length ? `Installiert: ${installed.join(", ")}` : "Alle nötigen Bibliotheken sind schon da");
      })}>Bibliotheken installieren</button>}</div>
    <p className="muted">Wähle, was du an dein Board anschliesst. OpenMCI zeigt die Verkabelung, startet das Bauteil in setup() und gibt dir einfache Befehle dafür.</p>
    <div className="pin-tools"><select aria-label="Bauteil hinzufügen" value="" disabled={busy || !board.id} onChange={event => { if (event.target.value) add(event.target.value); }}>
      <option value="">Bauteil hinzufügen …</option>
      {groups.map(group => <optgroup key={group} label={group}>{Object.entries(partTypes).filter(([, type]) => type.group === group).map(([id, type]) => <option key={id} value={id}>{type.name}</option>)}</optgroup>)}
    </select></div>
    {parts.map((part, index) => {
      const type = partTypes[part.type];
      return <div className="part" key={index}>
        <div className="card-head"><h3>{type.name}</h3><button className="danger" disabled={busy} onClick={() => update(index, undefined)}>Entfernen</button></div>
        <p className="muted">{type.text}</p>
        <div className="device-form">
          <label>Name im Programm <input value={part.name} maxLength={24} disabled={busy} onChange={event => update(index, { ...part, name: event.target.value })} /></label>
          {type.signals.map(signal => pinField(part, index, signal))}
          {type.options?.map(option => typeof option.value === "boolean"
            ? <label className="part-check" key={option.key}><input type="checkbox" checked={part.options[option.key] === true} disabled={busy} onChange={event => update(index, { ...part, options: { ...part.options, [option.key]: event.target.checked } })} /> {option.label}</label>
            : <label key={option.key}>{option.label} <input type="number" min={option.min} max={option.max} value={Number.isFinite(part.options[option.key]) ? Number(part.options[option.key]) : ""} disabled={busy}
              onChange={event => update(index, { ...part, options: { ...part.options, [option.key]: event.target.valueAsNumber } })} /></label>)}
        </div>
        <div className="part-help">
          <div><strong>Verkabelung</strong><ul>
            {type.signals.map(signal => <li key={signal.key}>{signal.label} an {part.pins[signal.key] === undefined ? "den gewählten Pin" : layout ? pinLabel(layout, part.pins[signal.key]) : `Pin ${part.pins[signal.key]}`}</li>)}
            {type.wiring.map(text => <li key={text}>{text}</li>)}
          </ul></div>
          <div><strong>So benutzt du es in loop()</strong><pre>{type.example(part.name || "name").join("\n")}</pre></div>
        </div>
        {type.note && <p className="callout warn">{type.note}</p>}
      </div>;
    })}
  </section>;
}
