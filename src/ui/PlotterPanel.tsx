// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { save } from "../dialogs";
import { useEffect, useRef, useState } from "react";
import { axis, csv, newRecorder, series, thin, type Trigger } from "../plotter";
import type { UsbMonitor } from "../usb-monitor";

const number = (value: number) => Number(value.toPrecision(6)).toLocaleString("de-CH");

/** Line chart of the values a program prints, like the plotter of the Arduino IDE, with trigger and CSV. */
export function PlotterPanel({ usb, report }: { usb: UsbMonitor; report(text: string): void }) {
  const { recorder, span, setSpan, restart } = usb.plot;
  const [hidden, setHidden] = useState<string[]>([]);
  const [size, setSize] = useState({ width: 800, height: 140 });
  const [hover, setHover] = useState<number>();
  const [edge, setEdge] = useState<Trigger["edge"]>("rise");
  const [level, setLevel] = useState("0");
  const [channel, setChannel] = useState("");
  const [, redraw] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.max(200, entry.contentRect.width), height: Math.max(80, entry.contentRect.height) }));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);

  const { channels, points, state } = recorder;
  const colour = (name: string) => `var(--plot-${channels.indexOf(name) + 1})`;
  const shown = channels.filter(name => !hidden.includes(name));
  const lines = shown.map(name => ({ name, points: series(recorder, name) }));
  const values = lines.flatMap(line => line.points.map(point => point.value));
  const ticks = axis(values.reduce((a, b) => Math.min(a, b), Infinity), values.reduce((a, b) => Math.max(a, b), -Infinity));
  const left = 56, right = 12, top = 8, bottom = 20;
  const end = points.at(-1)?.t ?? 0;
  const from = end - span;
  const plotWidth = size.width - left - right;
  const x = (t: number) => left + (t - from) / span * plotWidth;
  const y = (value: number) => top + (ticks.at(-1)! - value) / (ticks.at(-1)! - ticks[0]) * (size.height - top - bottom);
  const nearest = (list: { t: number; value: number }[], t: number) => list.reduce<{ t: number; value: number } | undefined>((best, point) => !best || Math.abs(point.t - t) < Math.abs(best.t - t) ? point : best, undefined);
  const hoverTime = hover === undefined ? undefined : from + (hover - left) / plotWidth * span;

  function setState(next: typeof state, trigger?: Trigger) {
    recorder.state = next;
    recorder.trigger = trigger;
    recorder.triggeredAt = undefined;
    redraw(value => value + 1);
  }

  return <div className="plotter">
    <div className="pin-tools plot-tools">
      <button onClick={() => setState(state === "stopped" ? "running" : "stopped")}>{state === "stopped" ? "Weiter" : "Anhalten"}</button>
      <button className="ghost" onClick={() => { restart(newRecorder()); setHidden([]); }}>Leeren</button>
      <label>Zeitfenster <select value={span} onChange={event => setSpan(Number(event.target.value))}>
        {[5, 10, 30, 60, 300].map(seconds => <option key={seconds} value={seconds * 1000}>{seconds < 60 ? `${seconds} s` : `${seconds / 60} min`}</option>)}
      </select></label>
      <label>Trigger <select value={channel} onChange={event => { setChannel(event.target.value); if (!event.target.value && state === "armed") setState("running"); }}>
        <option value="">Aus</option>{channels.map(name => <option key={name}>{name}</option>)}
      </select></label>
      {channel && <>
        <select aria-label="Richtung" value={edge} onChange={event => setEdge(event.target.value as Trigger["edge"])}><option value="rise">steigt über</option><option value="fall">fällt unter</option></select>
        <input aria-label="Schwelle" className="plot-level" inputMode="decimal" value={level} onChange={event => setLevel(event.target.value)} />
        <button disabled={!Number.isFinite(Number(level.replace(",", ".")))} onClick={() => setState("armed", { channel, edge, level: Number(level.replace(",", ".")) })}>{state === "armed" ? "Wartet …" : "Scharf stellen"}</button>
      </>}
      <button disabled={!points.length} onClick={() => void (async () => {
        const path = await save({ title: "Messung speichern", defaultPath: "messung.csv", filters: [{ name: "CSV-Tabelle", extensions: ["csv"] }] });
        if (typeof path !== "string") return;
        await invoke("save_text", { path, text: `﻿${csv(recorder)}` });
        report("Messung gespeichert");
      })().catch(error => report(String(error)))}>Als CSV speichern</button>
      <span className="panel-note">{{ running: "", armed: "Wartet auf den Trigger", triggered: "Ausgelöst", stopped: recorder.triggeredAt ? "Ausgelöst und angehalten" : "Angehalten" }[state]}</span>
    </div>
    <div className="plot-body">
      <div className="plot-area" ref={host}>
        {points.length > 0 ? <svg width={size.width} height={size.height} role="img" aria-label={`Verlauf von ${shown.join(", ")}`}
          onPointerMove={event => setHover(Math.min(size.width - right, Math.max(left, event.clientX - event.currentTarget.getBoundingClientRect().left)))} onPointerLeave={() => setHover(undefined)}>
          {ticks.map(tick => <g key={tick}><line className="plot-grid" x1={left} x2={size.width - right} y1={y(tick)} y2={y(tick)} /><text className="plot-tick" x={left - 6} y={y(tick) + 4} textAnchor="end">{number(tick)}</text></g>)}
          {[0, .5, 1].map(part => <text key={part} className="plot-tick" x={left + part * plotWidth} y={size.height - 5} textAnchor={part === 0 ? "start" : part === 1 ? "end" : "middle"}>{part === 1 ? "jetzt" : `−${number(span * (1 - part) / 1000)} s`}</text>)}
          <clipPath id="plot-clip"><rect x={left} y={0} width={plotWidth} height={size.height} /></clipPath>
          <g clipPath="url(#plot-clip)">
            {recorder.triggeredAt !== undefined && <line className="plot-cross" x1={x(recorder.triggeredAt)} x2={x(recorder.triggeredAt)} y1={top} y2={size.height - bottom} strokeDasharray="4 3" />}
            {lines.map(line => <polyline key={line.name} fill="none" stroke={colour(line.name)} strokeWidth={2} strokeLinejoin="round"
              points={thin(line.points, plotWidth).map(point => `${x(point.t).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ")} />)}
          </g>
          {hover !== undefined && <line className="plot-cross" x1={hover} x2={hover} y1={top} y2={size.height - bottom} />}
        </svg> : <p className="panel-empty">{usb.active ? "Warte auf Zahlen. Schreibe im Sketch zum Beispiel: Serial.printf(\"temperatur:%.1f\\n\", wert);" : "Verbinde links den USB-Port. Der Plotter zeichnet alle Zahlen, die dein Programm mit Serial ausgibt."}</p>}
      </div>
      {channels.length > 0 && <ul className="plot-legend" aria-label="Signale">
        {channels.map(name => {
          const points = series(recorder, name);
          const value = hoverTime === undefined ? points.at(-1)?.value : nearest(points, hoverTime)?.value;
          return <li key={name}><button className="ghost" aria-pressed={!hidden.includes(name)} title="Ein- oder ausblenden" onClick={() => setHidden(current => current.includes(name) ? current.filter(entry => entry !== name) : [...current, name])}>
            <i style={{ background: hidden.includes(name) ? "var(--text-faint)" : colour(name) }} /><strong>{value === undefined ? "—" : number(value)}</strong><span>{name}</span></button></li>;
        })}
      </ul>}
    </div>
  </div>;
}
