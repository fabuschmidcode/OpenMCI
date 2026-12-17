// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { bindable, inputLabel, outputFor, readBindings, type Binding } from "../live-keys";
import { withKeys } from "../shortcuts";
import type { UsbMonitor } from "../usb-monitor";

const ms = (micros: number) => `${(micros / 1000).toLocaleString("de-CH", { maximumFractionDigits: 2 })} ms`;

/** Tasks and cycle times reported by the diagnosis in the user's own program. */
export function TaskMetrics({ usb }: { usb: UsbMonitor }) {
  const tasks = Object.values(usb.tasks).filter(task => usb.now - task.seen <= 3000);
  const cycles = Object.values(usb.cycles).filter(cycle => usb.now - cycle.seen <= 3000);
  if (!usb.connected || (!tasks.length && !cycles.length)) return null;
  return <details className="live-metrics" open>
    <summary>Tasks und Zykluszeiten</summary>
    {cycles.length > 0 && <table className="data-table"><thead><tr><th>Zyklus</th><th>Soll</th><th>Ist</th><th>Laufzeit</th></tr></thead>
      <tbody>{cycles.map(cycle => <tr key={cycle.name} data-late={cycle.cycle > cycle.wanted * 1.2}><td>{cycle.name}</td><td>{ms(cycle.wanted)}</td><td>{ms(cycle.cycle)}</td><td>{ms(cycle.run)}</td></tr>)}</tbody></table>}
    {tasks.length > 0 && <table className="data-table"><thead><tr><th>Task</th><th>Zustand</th><th>Prio</th><th>Kern</th><th>Stack frei</th><th>Last</th></tr></thead>
      <tbody>{tasks.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)).map(task => <tr key={task.name} data-late={task.stack < 300}>
        <td>{task.name}</td><td>{task.state}</td><td>{task.priority}</td><td>{task.core}</td><td>{task.stack} B</td><td>{task.load === undefined ? "—" : `${task.load.toLocaleString("de-CH")} %`}</td></tr>)}</tbody></table>}
  </details>;
}

/** Switches digital outputs by key or gamepad. Off until the user turns it on; Escape stops it. */
export function LiveKeys({ board, outputs, usb, disabled }: { board: string; outputs: { gpio: number; label: string }[]; usb: UsbMonitor; disabled: boolean }) {
  const storage = `core-studio.live-keys.${board}`;
  const [bindings, setBindings] = useState<Binding[]>(() => readBindings(localStorage.getItem(storage)));
  const [active, setActive] = useState(false);
  const [learning, setLearning] = useState<number>();
  const [error, setError] = useState("");
  const latest = useRef({ usb, bindings });
  latest.current = { usb, bindings };
  const queue = useRef(Promise.resolve());
  function save(next: Binding[]) {
    setBindings(next);
    localStorage.setItem(storage, JSON.stringify(next));
  }
  const usable = usb.connected && !disabled;
  useEffect(() => { if (!usable) setActive(false); }, [usable]);

  function input(code: string, pressed: boolean) {
    if (learning !== undefined) {
      if (!pressed || !bindable(code)) return false;
      save([...bindings.filter(entry => entry.gpio !== learning && entry.input !== code), { input: code, gpio: learning, mode: "hold" }]);
      setLearning(undefined);
      return true;
    }
    const binding = latest.current.bindings.find(entry => entry.input === code);
    if (!active || !binding) return false;
    // One after the other, so letting go never gets lost behind a running command.
    queue.current = queue.current.then(async () => {
      const value = outputFor(binding, pressed, latest.current.usb.outputs[binding.gpio]?.value);
      if (value !== undefined) await latest.current.usb.controlOutput({ action: "set", gpio: binding.gpio, kind: "D", value });
    }).catch(reason => { setActive(false); setError(String(reason)); });
    return true;
  }
  const handle = useRef(input);
  handle.current = input;

  useEffect(() => {
    if (!active && learning === undefined) return;
    const stop = () => {
      setActive(false);
      setLearning(undefined);
      if (active) queue.current = queue.current.then(() => latest.current.usb.controlOutput({ action: "release" })).catch(() => undefined);
    };
    const down = (event: KeyboardEvent) => {
      if (event.code === "Escape") return stop();
      if (event.ctrlKey || event.altKey || event.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test((event.target as HTMLElement).tagName)) return;
      if (event.repeat ? latest.current.bindings.some(entry => entry.input === event.code) : handle.current(event.code, true)) event.preventDefault();
    };
    const up = (event: KeyboardEvent) => { handle.current(event.code, false); };
    // Leaving the window hides the key release, so control ends there.
    const blur = () => stop();
    const pressed = new Set<string>();
    const pads = setInterval(() => {
      for (const pad of navigator.getGamepads()) pad?.buttons.forEach((button, index) => {
        const code = `Pad${index}`;
        if (button.pressed === pressed.has(code)) return;
        if (button.pressed) pressed.add(code); else pressed.delete(code);
        handle.current(code, button.pressed);
      });
    }, 40);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      clearInterval(pads);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [active, learning]);

  if (!outputs.length) return null;
  return <details className="live-metrics">
    <summary>Tastatur und Controller{active ? " · aktiv" : ""}</summary>
    <div className="pin-tools">
      <button className={active ? "danger" : "primary"} title={active ? withKeys(t("Steuerung beenden"), "stopControl") : undefined} disabled={!usable || (!active && !bindings.length)} onClick={() => {
        setError("");
        if (active) void usb.controlOutput({ action: "release" }).catch(() => undefined);
        setActive(!active);
      }}>{active ? "Steuerung beenden" : "Steuerung starten"}</button>
    </div>
    {active && <p className="callout warn" role="status">Tasten schalten jetzt echte Ausgänge. Esc beendet die Steuerung.</p>}
    {error && <p role="alert">{error}</p>}
    {outputs.map(({ gpio, label }) => {
      const binding = bindings.find(entry => entry.gpio === gpio);
      return <div className="pin-tools" key={gpio}>
        <strong>{label}</strong>
        <button disabled={active} onClick={() => setLearning(learning === gpio ? undefined : gpio)}>{learning === gpio ? "Taste drücken …" : binding ? inputLabel(binding.input) : "Taste zuordnen"}</button>
        {binding && <>
          <select aria-label={`${label}: Verhalten`} value={binding.mode} disabled={active} onChange={event => save(bindings.map(entry => entry === binding ? { ...entry, mode: event.target.value as Binding["mode"] } : entry))}>
            <option value="hold">Ein, solange gedrückt</option><option value="toggle">Umschalten</option>
          </select>
          <button className="ghost" disabled={active} onClick={() => save(bindings.filter(entry => entry !== binding))}>Entfernen</button>
        </>}
      </div>;
    })}
  </details>;
}
