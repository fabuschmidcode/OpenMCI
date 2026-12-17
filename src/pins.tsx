// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Icon } from "./ui/icons";
import {
  assignable, editable, filters, layoutFor, modeChoices, modes, pinCaution, pinCode, pinLabel, pinSupports,
  type Capability, type PinAssignment, type Pins,
} from "./board-pins";

export { pinCode, type PinAssignment, type Pins } from "./board-pins";

// Mode colours come from the theme (see style.css), so they work in dark and light.
const modeColor: Record<PinAssignment["mode"], string> = {
  input: "var(--mode-input)", pullup: "var(--mode-input)", touch: "var(--mode-touch)",
  output: "var(--mode-output)", analog: "var(--mode-analog)", pwm: "var(--mode-pwm)", dac: "var(--mode-dac)",
};
const legend: [string, string][] = [
  ["var(--mode-input)", "Eingang"], ["var(--mode-output)", "Ausgang"], ["var(--mode-analog)", "Analog"],
  ["var(--mode-pwm)", "PWM"], ["var(--mode-touch)", "Touch"], ["var(--mode-dac)", "DAC"],
  ["var(--pin-free)", "frei"], ["var(--pin-fixed)", "fest belegt"],
];
/** Signals of interfaces on the pins of the live view. */
export type PinSignals = {
  /** Rows above the board. */
  bar: ReactNode;
  /** What a pin carries, e.g. "UART 1 RX". */
  label(gpio: number): string | undefined;
  /** Set while the user places a signal: the pins that take it. */
  accepts?: (gpio: number) => boolean;
  place(gpio: number): void; release(gpio: number): void;
};

const outputModes = new Set<PinAssignment["mode"]>(["output", "pwm", "dac"]);

export function PinDesigner({ pins, found, change, disabled, board, applied, apply, live, switchView, tools, signals }: {
  pins: Pins; change: (pins: Pins) => void; disabled: boolean; board: string;
  /** Pins read from the code of the sketch; shown where nothing is assigned. */
  found?: Pins;
  applied?: boolean; apply?: () => void; live?: (gpio: number, pin: PinAssignment) => ReactNode; switchView?: () => void; tools?: ReactNode; signals?: PinSignals;
}) {
  const layout = layoutFor(board);
  const compact = layout?.style === "compact";
  const rows = Math.max(...(layout?.headers ?? [[]]).map(side => side.length), 1);
  const step = compact ? (live ? 28 : 23) : (live ? 25 : 17);
  const top = compact ? 64 : 51;
  const width = live ? 1040 : 610;
  // Same sizes as the former hand-drawn XIAO (7 rows) and Waveshare (22 rows) views.
  const height = top + (rows - 1) * step + (compact ? (live ? 30 : 33) : (live ? 50 : 52));
  const initial = { x: (360 - width) / 2, y: 0, zoom: 100 };
  const [selected, setSelected] = useState<{ id: string; pin: string | number }>();
  const [filter, setFilter] = useState<Capability>();
  // Pins that need care are offered only on request; a design that already uses one starts with them shown.
  const [safeOnly, setSafeOnly] = useState(() => !layout || !Object.keys(pins).some(key => pinCaution(layout, Number(key)) !== undefined));
  const [camera, setCamera] = useState(initial);
  const viewport = useRef<SVGSVGElement>(null);
  const pan = useRef<{ id: number; x: number; y: number; scale: number } | undefined>(undefined);
  const { x, y, zoom } = camera;
  function changeZoom(delta: number, anchor: { x: number; y: number }) {
    setCamera(current => {
      const next = Math.max(75, Math.min(350, current.zoom + delta));
      return {
        zoom: next,
        x: anchor.x - (anchor.x - current.x) * current.zoom / next,
        y: anchor.y - (anchor.y - current.y) * current.zoom / next,
      };
    });
  }
  useEffect(() => {
    const svg = viewport.current;
    if (!svg) return;
    function wheel(event: WheelEvent) {
      const matrix = svg?.getScreenCTM();
      if (!matrix || !event.deltaY) return;
      event.preventDefault();
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      changeZoom(event.deltaY < 0 ? 25 : -25, point);
    }
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  }, []);
  if (!layout) return <p className="empty">Für dieses Board gibt es noch keine Pin-Grafik.</p>;
  const code = live ? undefined : pinCode(pins, board);
  const gpio = typeof selected?.pin === "number" ? selected.pin : undefined;
  const assignment = gpio === undefined ? undefined : pins[gpio];
  const read = gpio === undefined || assignment ? undefined : found?.[gpio];
  const signal = gpio === undefined ? undefined : signals?.label(gpio);
  const choices = gpio === undefined ? undefined : modeChoices(layout, gpio);
  // The live test uses the freely assignable pins only. An assigned pin always stays editable, so it can be reset.
  const usable = (pin: number) => live ? editable(layout, pin) : assignable(layout, pin, safeOnly) || !!pins[pin];
  const caution = gpio === undefined || live ? undefined : pinCaution(layout, gpio);
  function update(mode?: PinAssignment["mode"], name = assignment?.name ?? "") {
    if (gpio === undefined || !layout || !usable(gpio)) return;
    const next = { ...pins };
    if (mode) next[gpio] = { mode, name };
    else delete next[gpio];
    change(next);
  }

  // The whole board takes a dragged signal, or letting go right after reaching a pin would be missed. Only pins use it.
  function dragOver(event: DragEvent) {
    if (!signals?.accepts) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  return <div className={live ? "designer live-designer" : "designer"}>
    <div className="board-view">
      {!live && <label className="pin-safe"><input type="checkbox" checked={safeOnly} onChange={event => setSafeOnly(event.target.checked)} /> Nur sichere Pins verwenden</label>}
      <div className="pin-tools" aria-label="Pin-Fähigkeiten">
        {filters.map(([key, label]) => <button key={key} aria-pressed={filter === key}
          onClick={() => setFilter(filter === key ? undefined : key)}>{label}</button>)}
      </div>
      {!layout.checked && <p className="pin-unchecked">Belegung nach Herstellerplan, am Board noch nicht geprüft. Vergleiche die Beschriftung auf deinem Board.</p>}
      {switchView && <div className="pin-tools">
        <button onClick={switchView}>{live ? "Pin-Designer" : "Live-Ansicht"}</button>
      </div>}
      {signals?.bar}
      <div className="board-scroll">
      <svg ref={viewport} viewBox={`${x} ${y} ${width * 100 / zoom} ${height * 100 / zoom}`}
        aria-label={`Pinout ${layout.label}`} className="pin-board"
        onContextMenu={event => event.preventDefault()}
        onDragEnter={dragOver} onDragOver={dragOver}
        onPointerDown={event => {
          if (event.button !== 2) return;
          const scale = event.currentTarget.getScreenCTM()?.a;
          if (!scale) return;
          event.preventDefault();
          pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, scale };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const drag = pan.current;
          if (!drag || drag.id !== event.pointerId) return;
          const dx = (event.clientX - drag.x) / drag.scale;
          const dy = (event.clientY - drag.y) / drag.scale;
          drag.x = event.clientX;
          drag.y = event.clientY;
          setCamera(current => ({ ...current, x: current.x - dx, y: current.y - dy }));
        }}
        onLostPointerCapture={() => { pan.current = undefined; }}>
        {layout.picture ? <image href={layout.picture} x="99" y="10" width="162" height={height - 22} preserveAspectRatio="xMidYMid meet" /> : compact ? <>
          <rect className="pcb" x="99" y="14" width="162" height={height - 25} rx="9" />
          <rect className="pcb-metal" x="155" y="9" width="50" height="28" rx="3" />
          <text className="pcb-ink" x="180" y="52" textAnchor="middle" fontSize="10">USB-C</text>
          <rect className="pcb-part" x="140" y="78" width="80" height="82" rx="5" />
          <text className="pcb-chip-ink" x="180" y="123" textAnchor="middle" fontSize={layout.label.length > 14 ? 10 : 12}>{layout.label}</text>
        </> : <>
        <rect className="pcb" x="99" y="10" width="162" height={height - 22} rx="10" />
        {[117, 243].flatMap(x => [25, height - 28].map(y => <circle className="pcb-hole" key={`${x},${y}`} cx={x} cy={y} r="6" />))}
        <rect className="pcb-part" x="137" y="32" width="86" height="106" rx="5" />
        <path d="M148 55h13V42h16v13h16V42h16v13h7" fill="none" stroke="#e0aa57" strokeWidth="3" />
        <text className="pcb-chip-ink" x="180" y="95" textAnchor="middle" fontSize="11">{layout.chip}</text>
        <rect className="pcb-dark" x="156" y="179" width="48" height="43" rx="2" />
        <rect className="pcb-metal" x="160" y={height - 43} width="40" height="30" rx="4" />
        <text className="pcb-ink" x="180" y={height - 52} textAnchor="middle" fontSize="10">USB-C</text>
        </>}
        {layout.headers.map((side, column) => side.map((pin, row) => {
          const id = `${column}-${row}`;
          const y = top + row * step;
          const x = column ? 248 : 112;
          const printed = typeof pin === "number" ? layout.printed[pin] : undefined;
          const label = pinLabel(layout, pin);
          const free = typeof pin === "number" && usable(pin);
          const careful = free && !live && pinCaution(layout, pin as number) !== undefined;
          const carried = typeof pin === "number" ? signals?.label(pin) : undefined;
          const active = typeof pin === "number" && !carried ? pins[pin] ?? found?.[pin] : undefined;
          const fromCode = !!active && !pins[pin as number];
          const target = typeof pin === "number" && !!signals?.accepts?.(pin);
          const towardRight = active && outputModes.has(active.mode) ? column === 1 : column === 0;
          const color = carried ? "var(--mode-bus)" : active ? modeColor[active.mode] : undefined;
          const arrowX = column ? (compact ? 347 : 320) : (compact ? 12 : 38);
          const tip = arrowX + (towardRight ? 7 : -7);
          const highlighted = target || (filter !== undefined && pinSupports(layout, pin, filter));
          const dimmed = signals?.accepts ? !target : filter && !highlighted && selected?.id !== id;
          function choose() {
            if (signals?.accepts) {
              if (target) signals.place(pin as number);
              return;
            }
            setSelected({ id, pin });
          }
          return <g key={id} className="pin" role="button" tabIndex={0} aria-label={carried ? `${label}, ${carried}` : label}
            aria-pressed={selected?.id === id} data-target={target}
            opacity={dimmed ? .3 : 1}
            onClick={choose}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                choose();
              }
            }}
            onDrop={target ? event => { event.preventDefault(); signals?.place(pin as number); } : undefined}>
            {target ? <rect className="pin-row" x={column ? 234 : 4} y={y - step / 2 + 1} width="122" height={step - 2} rx="3" />
              : <rect className="pin-row" x={column ? 234 : 18} y={y - 8} width="108" height="16" rx="3" />}
            <circle cx={x} cy={y} r={highlighted ? 6 : 5} style={{ fill: color ?? (highlighted ? "var(--pin-hl)" : careful ? "var(--warning)" : free ? "var(--pin-free)" : "var(--pin-fixed)"),
              stroke: highlighted ? "var(--text)" : "var(--pcb)" }} />
            <text className="pin-label" x={column ? 266 : 93} y={y + 4} textAnchor={column ? "start" : "end"} fontSize="11">
              {printed && column ? <><tspan fontWeight="700">{printed}</tspan><tspan className="pin-label-sub" fontSize="9"> · GPIO {pin}</tspan></> :
                printed ? <><tspan className="pin-label-sub" fontSize="9">GPIO {pin} · </tspan><tspan fontWeight="700">{printed}</tspan></> : label}
            </text>
            {carried && <>
              <title>{carried} · {label}</title>
              <text x={arrowX + (column ? 4 : -4)} y={y + 4} textAnchor={column ? "start" : "end"} style={{ fill: color }} fontSize={14} fontWeight="600">{carried}</text>
            </>}
            {active && <>
              <title>{active.name || label} · {modes[active.mode]}{fromCode ? " · aus dem Code gelesen" : ""}</title>
              <path d={`M ${2 * arrowX - tip} ${y} H ${tip} M ${tip + (towardRight ? -5 : 5)} ${y - 4} L ${tip} ${y} L ${tip + (towardRight ? -5 : 5)} ${y + 4}`}
                style={{ stroke: color }} strokeWidth="2.8" strokeDasharray={fromCode ? "5 4" : undefined} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              {active.mode === "pullup" && <path d={`M ${arrowX} ${y - 1} v -8 m -3 3 l 3 -3 l 3 3`}
                style={{ stroke: color }} strokeWidth="2.3" fill="none" />}
              <text x={arrowX + (column ? 13 : -13)} y={y + 4}
                textAnchor={column ? "start" : "end"} style={{ fill: color }} fontSize={live ? 14 : 11} fontWeight="600">
                {active.name.trim().slice(0, live ? 16 : 23)}
              </text>
              {live && typeof pin === "number" && <foreignObject x={column ? 450 : -336} y={y - 12} width="248" height="25">
                <div className={`pin-overlay ${column ? "" : "pin-overlay-left"}`}
                  onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
                  {live(pin, active)}
                </div>
              </foreignObject>}
            </>}
          </g>;
        }))}
      </svg>
      </div>
      <div className="pin-legend" aria-label="Farblegende">
        {[...legend, ...safeOnly || live ? [] : [["var(--warning)", "mit Vorsicht"]], ...signals ? [["var(--mode-bus)", "Anschluss"]] : []].map(([color, text]) => <span key={text}><i style={{ background: color }} />{text}</span>)}
      </div>
    </div>
    <div className="pin-inspector">
      {tools}
      <div className="pin-head">
        <h2>{selected ? (gpio === undefined ? selected.pin : pinLabel(layout, gpio)) : "Pin auswählen"}</h2>
        {gpio !== undefined && !signal && usable(gpio) && <button className="pin-reset" disabled={disabled || !assignment}
          title="Pin zurücksetzen" aria-label="Pin zurücksetzen" onClick={() => update()}><Icon name="refresh" size={15} /></button>}
      </div>
      {selected && <p>{filters.filter(([key]) => pinSupports(layout, selected.pin, key)).map(([, label]) => label).join(" · ") || "Signal zur Anzeige"}
        {gpio !== undefined && layout.adc2.includes(gpio) && " · ADC2 (nicht mit WLAN/ESP-NOW)"}</p>}
      {gpio !== undefined && (layout.notes[gpio] ?? caution) && <p className="pin-note">{layout.notes[gpio] ?? caution}</p>}
      {read && <p className="pin-read">Aus dem Code gelesen: <strong>{modes[read.mode]}</strong>{read.name && <> <code>{read.name}</code></>}
        {gpio !== undefined && usable(gpio) && <button disabled={disabled} onClick={() => update(read.mode, read.name)}>Übernehmen</button>}</p>}
      {gpio !== undefined && signal ? <>
        <p>Belegt mit {signal}.</p>
        <button disabled={disabled} onClick={() => signals?.release(gpio)}>Pin freigeben</button>
      </> : gpio !== undefined && choices && usable(gpio) ? <>
        <div className="pin-choice">
          {([["input", "Eingang"], ["output", "Ausgang"]] as const).map(([direction, title]) => <div key={direction} className="pin-choice-row">
            <span>{title}</span>
            <div className="pin-types" aria-label={title}>
              {choices[direction].length ? choices[direction].map(([mode, label]) =>
                <button key={mode} disabled={disabled} aria-pressed={assignment?.mode === mode} onClick={() => update(mode)}>{label}</button>)
                : <em>nicht möglich</em>}
            </div>
          </div>)}
        </div>
        <label className="pin-name">Pin-Name
          <input disabled={disabled || !assignment} value={assignment?.name ?? ""} maxLength={40} placeholder={`GPIO_${gpio}`} onChange={event => assignment && update(assignment.mode, event.target.value)} />
        </label>
      </> : selected && <p>{gpio === undefined ? "Versorgung oder Reset"
        : caution ? "Kein sicherer Pin. Schalte «Nur sichere Pins verwenden» aus, um ihn trotzdem zu belegen."
        : layout.reserved[gpio] ?? "In diesem Profil nur zur Anzeige."}</p>}
      {code && <><h3>Arduino-C++</h3>
      {code.warnings.map(warning => <p key={warning} className="pin-warning" role="status">⚠ {warning}</p>)}
      {code.error ? <p role="alert">{code.error}</p> : code.text ? <>
        <button className="primary" disabled={disabled || !apply} onClick={apply}>{applied ? "Pin-Code aktualisieren" : "Pins in Sketch übernehmen"}</button>
        <textarea className="code-preview" aria-label="Pin-Code" readOnly value={code.text} />
      </> : applied ? <button disabled={disabled} onClick={apply}>Pin-Code aus Sketch entfernen</button>
        : <p>Weise einem Pin eine Funktion zu, um Code zu erzeugen.</p>}</>}
    </div>
  </div>;
}
