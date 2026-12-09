// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState, type ReactNode } from "react";
import { PinDesigner, type PinAssignment, type Pins } from "./pins";
import { layoutFor, modeAllowed } from "./board-pins";
import type { UsbMonitor } from "./usb-monitor";
import { assignSignal, busLabel, busProblem, readBuses, releasePin, signalAllowed, signalAt, type Bus, type Signal } from "./live-bus";
import { BusBar, BusCards } from "./ui/LiveBuses";
import { LiveKeys, TaskMetrics } from "./ui/LiveExtras";

export type TestPin = { gpio: number; mode: PinAssignment["mode"] };

const pwmMax = 4095;
const dacMax = 255;
const voltsMax = 3.3;

export function pwmRaw(value: number) {
  return Math.round(Math.min(pwmMax, Math.max(0, value)));
}

export function pwmFromVolts(value: number) {
  return pwmRaw(value / voltsMax * pwmMax);
}

function PwmControls({ label, value, disabled, change }: {
  label: string; value: number | null; disabled: boolean; change: (value: number) => void;
}) {
  const volts = value === null ? "" : (voltsMax * value / pwmMax).toFixed(3).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
  const [draft, setDraft] = useState<{ field: "volts" | "raw"; value: string; changed: boolean }>();
  function field(key: "volts" | "raw", current: string) {
    return <input aria-label={key === "volts" ? `${label}: PWM-Mittelwert in Volt von 0 bis 3,3` : `${label}: PWM-Rohwert von 0 bis 4095`}
      disabled={disabled} placeholder="—" inputMode={key === "volts" ? "decimal" : "numeric"} value={draft?.field === key ? draft.value : current}
      onFocus={() => setDraft({ field: key, value: current, changed: false })}
      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
      onBlur={() => {
        const value = draft?.changed ? draft.value.trim() : "";
        setDraft(undefined);
        if (disabled || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) return;
        const number = Number(value.replace(",", "."));
        if (Number.isFinite(number)) change(key === "volts" ? pwmFromVolts(number) : pwmRaw(number));
      }}
      onChange={event => setDraft({ field: key, value: event.target.value, changed: true })} />;
  }
  return <div className="pwm-controls" title="Bestätigter PWM-Tastgrad. Volt ist der berechnete Mittelwert bei 3,3 V.">
    <label>{field("volts", volts)} V</label><label>{field("raw", value === null ? "" : String(value))} / 4095</label>
  </div>;
}

export function LivePins({ board, pins, switchView, profileControl, usb, nativeUsb, startTest, busy, testStatus }: {
  board: string; pins: Pins; switchView: () => void; profileControl: ReactNode;
  usb: UsbMonitor;
  /** The board's own RX and TX are free, as USB does not need them. */
  nativeUsb: boolean;
  startTest: (pins: TestPin[], buses: Bus[]) => void; busy: boolean; testStatus: string;
}) {
  const layout = layoutFor(board);
  // The first ESP32 has no USB port of its own.
  const serialFree = nativeUsb && layout?.chip !== "ESP32";
  // The test sketch uses exactly the freely assignable pins of the board.
  const available = (layout?.editable ?? []).map(gpio => ({ gpio }));
  const [assignments, setAssignments] = useState<Pins>(() => {
    const selected: Pins = {};
    if (available[0]) selected[available[0].gpio] = { mode: "pullup", name: "" };
    if (available[1]) selected[available[1].gpio] = { mode: "output", name: "" };
    if (Object.keys(pins).length) {
      return Object.fromEntries(available.filter(pin => pins[pin.gpio]).map(pin => [pin.gpio, pins[pin.gpio]]));
    }
    return selected;
  });
  const storage = `core-studio.live-buses.${board}`;
  const [buses, setBuses] = useState<Bus[]>(() => layout ? readBuses(localStorage.getItem(storage), layout) : []);
  const [placing, setPlacing] = useState<Signal>();
  const [outputError, setOutputError] = useState("");
  const [changingOutput, setChangingOutput] = useState(false);
  const testPins = available.flatMap<TestPin>(({ gpio }) => {
    const mode = signalAt(buses, gpio) ? undefined : assignments[gpio]?.mode;
    return mode && layout && modeAllowed(layout, gpio, mode) ? [{ gpio, mode }] : [];
  });

  async function setOutput(gpio: number, kind: "D" | "P" | "A", value: number) {
    if (changingOutput || busy) return;
    setChangingOutput(true);
    setOutputError("");
    try {
      await usb.controlOutput({ action: "set", gpio, kind, value });
    } catch (error) {
      setOutputError(String(error));
    } finally {
      setChangingOutput(false);
    }
  }

  function changeBuses(next: Bus[]) {
    setBuses(next);
    localStorage.setItem(storage, JSON.stringify(next));
  }

  if (!layout || !available.length) return <div className="board-manager"><p>Wähle für Live-Pins ein Board mit Pin-Grafik unter «Boards».</p></div>;
  const locked = busy || usb.armed;
  const unfinished = buses.findIndex((_, index) => busProblem(buses, index, layout, serialFree));
  const signals = {
    bar: <BusBar buses={buses} change={changeBuses} placing={placing} setPlacing={setPlacing} layout={layout} nativeUsb={serialFree} disabled={locked} />,
    label(gpio: number) {
      const signal = signalAt(buses, gpio);
      return signal && `${busLabel(buses, signal.bus)} ${signal.name.toUpperCase()}`;
    },
    accepts: placing && !locked ? (gpio: number) => signalAllowed(layout, placing.name, gpio, serialFree) : undefined,
    place(gpio: number) {
      if (!placing) return;
      changeBuses(assignSignal(buses, placing, gpio));
      // The pin now belongs to the interface.
      setAssignments(({ [gpio]: _, ...rest }) => rest);
      setPlacing(undefined);
    },
    release: (gpio: number) => changeBuses(releasePin(buses, gpio)),
  };
  function overlay(gpio: number, pin: PinAssignment) {
    const label = pin.name.trim() || `GPIO ${gpio}`;
    if (pin.mode === "dac") {
      const report = usb.outputs[gpio];
      const current = usb.connected && report?.kind === "A" && usb.now - report.seen <= 800 ? report : undefined;
      const disabled = !current || busy || changingOutput;
      return <div className="pwm-overlay" title="DAC: echte Spannung, 0–255 entspricht 0–3,3 V">
        <input type="range" min={0} max={dacMax} aria-label={`${label}: DAC-Wert 0 bis 255`} disabled={disabled}
          value={current?.value ?? 0} onChange={event => void setOutput(gpio, "A", Number(event.target.value))} />
        <span>{current?.value === null || !current ? "—" : `${current.value} · ${(current.value / dacMax * voltsMax).toFixed(2).replace(".", ",")} V`}</span>
      </div>;
    }
    if (pin.mode === "output" || pin.mode === "pwm") {
      const kind = pin.mode === "output" ? "D" : "P";
      const report = usb.outputs[gpio];
      const current = usb.connected && report?.kind === kind && usb.now - report.seen <= 800 ? report : undefined;
      const disabled = !current || busy || changingOutput;
      if (kind === "D") return <button aria-label={`${label}: Digitalausgang umschalten`} aria-pressed={current?.value === 1}
        data-level={current?.value === 1 ? "high" : current?.value === 0 ? "low" : undefined} disabled={disabled} onClick={() => void setOutput(gpio, kind, current?.value === 0 ? 1 : 0)}>
        {current?.value === 1 ? "HIGH" : current?.value === 0 ? "LOW" : current ? "Hochohmig" : "—"}
      </button>;
      return <div className="pwm-overlay">
        <button aria-label={`${label}: PWM-Ausgang umschalten`} disabled={disabled}
          onClick={() => void setOutput(gpio, kind, current?.value === 0 ? pwmMax : 0)}>
          {!current ? "—" : current.value === null ? "Hochohmig" : current.value === 0 ? "LOW" : current.value === pwmMax ? "HIGH" : "PWM"}
        </button>
        <PwmControls label={label} value={current?.value ?? null} disabled={disabled}
          change={value => void setOutput(gpio, kind, value)} />
      </div>;
    }
    const reading = usb.readings[gpio];
    const kind = { analog: "a", pullup: "u", touch: "t" }[pin.mode as string] ?? "d";
    const matching = reading?.kind === kind;
    if (!usb.active || !matching || usb.now - reading.seen > 1500) return <span title="Kein aktueller Messwert">—</span>;
    return <span className="pin-value" data-level={kind === "d" || kind === "u" ? reading.value ? "high" : "low" : undefined}>
      {kind === "a" ? `${reading.value} / 4095 · ≈ ${(reading.value / 4095 * voltsMax).toFixed(2).replace(".", ",")} V` : kind === "t" ? `Touch ${reading.value}` : reading.value ? "HIGH" : "LOW"}
    </span>;
  }
  const tools = <>
    {profileControl}
    <div className="pin-tools">
      <span role="status">{usb.status}</span>
      {usb.connected && <button disabled={busy || unfinished >= 0 || (!testPins.length && !buses.length)}
        title={unfinished >= 0 ? `${busLabel(buses, unfinished)}: ${busProblem(buses, unfinished, layout, serialFree)}` : undefined} onClick={() => startTest(testPins, buses)}>Testprogramm starten</button>}
    </div>
    {testStatus && <p role="status">{testStatus}</p>}
    {outputError && <p role="alert">{outputError}</p>}
    {usb.armed && <div className="callout warn" role="status">Ausgänge sind von Hand gesteuert.
      <button onClick={() => void usb.controlOutput({ action: "release" }).catch(error => setOutputError(String(error)))}>Freigeben</button></div>}
    <BusCards buses={buses} usb={usb} layout={layout} nativeUsb={serialFree} disabled={busy} />
    <TaskMetrics usb={usb} />
    <LiveKeys board={board} usb={usb} disabled={busy} outputs={testPins.filter(pin => pin.mode === "output").map(({ gpio }) => ({ gpio, label: assignments[gpio]?.name.trim() || `GPIO ${gpio}` }))} />
    <p className="live-note">Die Werte kommen vom Testprogramm oder von deinem Programm, wenn du unter «Konfiguration» die Diagnose einschaltest. LOW ist grau, HIGH ist rot. Volt-Angaben sind aus 3,3 V berechnet und ungefähr.</p>
  </>;
  return <PinDesigner pins={assignments} change={setAssignments} disabled={locked} board={board}
    signals={signals} live={overlay} switchView={switchView} tools={tools} />;
}
