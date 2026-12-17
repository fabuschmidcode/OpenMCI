// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import { useRef, type ReactNode, type Ref } from "react";
import type { UsbMonitor } from "../usb-monitor";
import type { Diagnostic } from "../diagnostics";
import { memoryUse } from "../memory";
import { withKeys } from "../shortcuts";
import { Icon } from "./icons";
import { MemoryBar } from "./MemoryBar";


export type PanelTab = "output" | "problems" | "serial" | "plotter" | "search" | "simulator";
export function BottomPanel({ tab, setTab, open, setOpen, height, setHeight, log, status, diagnostics, jump, usb, serialRef, search, plotter, simulator, simulatorRunning, apart = false, setApart }: {
  tab: PanelTab; setTab: (tab: PanelTab) => void; open: boolean; setOpen: (open: boolean) => void;
  height: number; setHeight: (height: number) => void;
  log: string; status: string; diagnostics: Diagnostic[]; jump: (issue: Diagnostic) => void;
  usb: UsbMonitor; serialRef: Ref<HTMLPreElement>; search: ReactNode; plotter: ReactNode; simulator: ReactNode; simulatorRunning: boolean;
  /** The panel has a window of its own. */
  apart?: boolean; setApart(apart: boolean): void;
}) {
  const memory = memoryUse(log);
  const drag = useRef<{ y: number; height: number }>(undefined);
  const tabs: [PanelTab, string, number?][] = [["output", t("Ausgabe")], ["problems", t("Probleme"), diagnostics.length], ["serial", t("Seriell")], ["plotter", t("Plotter")], ["simulator", t("Simulator")], ["search", t("Suche")]];
  if (apart) open = true;
  return <section className="bottom-panel" data-open={open} data-apart={apart} aria-label={t("Ausgabe-Panel")}>
    {open && !apart && <div className="panel-resize" role="separator" aria-orientation="horizontal" aria-label={t("Panelhöhe ändern")}
      onPointerDown={event => {
        drag.current = { y: event.clientY, height };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (!drag.current) return;
        setHeight(Math.round(Math.min(window.innerHeight * .7, Math.max(120, drag.current.height + drag.current.y - event.clientY))));
      }}
      onLostPointerCapture={() => { drag.current = undefined; }} />}
    <div className="panel-tabs" role="tablist">
      {tabs.map(([id, label, count]) => <button key={id} role="tab" aria-selected={open && tab === id}
        title={id === "serial" ? withKeys(t("Serieller Monitor"), "monitor") : id === "search" ? withKeys(t("Im ganzen Projekt suchen"), "search") : undefined}
        onClick={() => { if (open && tab === id && !apart) setOpen(false); else { setTab(id); setOpen(true); } }}>
        {label}{count ? <span className="count">{count}</span> : null}
        {id === "serial" && usb.active && <span className="live-dot" aria-label={t("verbunden")} />}
        {id === "simulator" && simulatorRunning && <span className="live-dot" aria-label={t("läuft")} />}
      </button>)}
      <span className="panel-spacer" />
      {open && tab === "serial" && <div className="panel-actions">
        <select aria-label={t("Baudrate")} value={usb.baud} disabled={usb.active} onChange={event => usb.setBaud(Number(event.target.value))}>
          {[9600, 19200, 38400, 57600, 115200, 230400].map(baud => <option key={baud} value={baud}>{baud} Baud</option>)}
        </select>
        <label title={t("Zeilen, mit denen Pins und Tasks an OpenMCI gemeldet werden")}><input type="checkbox" checked={usb.showRaw} onChange={event => usb.setShowRaw(event.target.checked)} /> Diagnosezeilen</label>
        <button className="ghost" disabled={!usb.lines.length} onClick={usb.clear}>{t("Leeren")}</button>
        <span className="panel-note">{usb.status}</span>
      </div>}
      <button className="icon-btn" title={apart ? t("Zurück ins Hauptfenster") : t("In eigenem Fenster zeigen")} aria-label={apart ? t("Zurück ins Hauptfenster") : t("In eigenem Fenster zeigen")}
        onClick={() => setApart(!apart)}><Icon name={apart ? "dock" : "popOut"} size={16} /></button>
      {!apart && <button className="icon-btn" title={withKeys(open ? t("Panel einklappen") : t("Panel ausklappen"), "panel")}
        aria-label={open ? t("Panel einklappen") : t("Panel ausklappen")} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronUp"} size={16} />
      </button>}
    </div>
    {open && <div className="panel-body" style={apart ? undefined : { height }}>
      {tab === "output" && (log ? <>
        {(memory.flash || memory.ram) && <div className="memory-bars"><MemoryBar label="Programm (Flash)" memory={memory.flash} /><MemoryBar label="Variablen (RAM)" memory={memory.ram} /></div>}
        <pre className="log">{log}</pre></> : <p className="panel-empty">{status}</p>)}
      {tab === "problems" && (diagnostics.length ? <ul className="diagnostics">
        {diagnostics.map(issue => <li key={issue.index}>
          <button onClick={() => jump(issue)}>
            <Icon name="alert" size={14} className="danger" />
            <span className="diag-message">{issue.message}</span>
            <span className="diag-place">{issue.file.split(/[\\/]/).at(-1)} · {issue.row}:{issue.column}</span>
          </button>
        </li>)}
      </ul> : <p className="panel-empty">{t("Keine Probleme im Sketch.")}</p>)}
      {tab === "search" && search}
      {tab === "plotter" && plotter}
      {tab === "simulator" && simulator}
      {tab === "serial" && (usb.lines.length
        ? <pre ref={serialRef} className="log">{usb.lines.join("\n")}</pre>
        : <p className="panel-empty">{usb.active ? t("Warte auf serielle Daten …") : t("Wähle links einen USB-Port und klicke auf «Verbinden».")}</p>)}
    </div>}
  </section>;
}
