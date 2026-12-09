// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReactNode } from "react";
import { layoutFor } from "../board-pins";
import { chipOf, hasTasks, queueTypes, resourceLabels, type Generator, type Resource, type ResourceKind, type Task } from "../generator";
import type { BoardProfile } from "../project";
import { startedByFlow } from "../rtos";

const cycles = [10, 20, 50, 100, 250, 500, 1000, 5000];

/** Name that is not taken yet: basis, basis2, basis3 … */
export function freeName(basis: string, generator: Generator, alsoTaken: string[] = []) {
  const taken = new Set([...[...generator.interfaces, ...generator.tasks, ...generator.resources].map(entry => entry.name), ...alsoTaken].map(name => name.toLowerCase()));
  let name = basis;
  for (let number = 2; taken.has(name); number++) name = `${basis}${number}`;
  return name;
}

export const replaceAt = <T,>(list: T[], index: number, next: T | undefined) => list.flatMap((entry, at) => at === index ? next ? [next] : [] : [entry]);

export function NumberField({ label, value, change, busy, ...extra }: { label: string; value: number; change(value: number): void; busy: boolean; min?: number; max?: number; step?: number; list?: string }) {
  return <label>{label} <input type="number" value={Number.isFinite(value) ? value : ""} disabled={busy} onChange={event => change(event.target.valueAsNumber)} {...extra} /></label>;
}

/** Settings of one task, without its name. `children` go to the row with the check boxes. */
export function TaskFields({ task, change, generator, board, busy, children }: {
  task: Task; change(next: Task): void; generator: Generator; board: BoardProfile; busy: boolean; children?: ReactNode;
}) {
  const rtos = hasTasks(board.fqbn);
  const cores = chipOf(layoutFor(board.id)).cores;
  const events = generator.tasks.filter(other => other.kind === "event" && other.name !== task.name);
  return <>
    {task.kind === "cyclic" && <NumberField label="Alle … ms" value={task.period} busy={busy} min={1} list="cycle-times" change={period => change({ ...task, period })} />}
    {rtos && <>
      <NumberField label="Priorität (0–24)" value={task.priority} busy={busy} min={0} max={24} change={priority => change({ ...task, priority })} />
      <NumberField label="Stack (Byte)" value={task.stack} busy={busy} min={1024} step={512} change={stack => change({ ...task, stack })} />
      <label>CPU-Kern <select value={task.core} disabled={busy} onChange={event => change({ ...task, core: Number(event.target.value) })}>
        <option value={-1}>Egal</option>{Array.from({ length: cores }, (_, core) => <option key={core} value={core}>Kern {core}</option>)}
      </select></label>
      {(events.length > 0 || task.next) && <label title="Löst nach jedem Durchlauf einen Ereignis-Task aus">Danach auslösen <select value={task.next ?? ""} disabled={busy} onChange={event => {
        const { next: _old, ...rest } = task;
        change(event.target.value ? { ...rest, next: event.target.value } : rest);
      }}>
        <option value="">Nichts</option>
        {task.next && !events.some(other => other.name === task.next) && <option value={task.next}>{task.next}</option>}
        {events.map(other => <option key={other.name} value={other.name}>{other.name}</option>)}
      </select></label>}
    </>}
    <div className="pin-tools">
      {rtos && (startedByFlow(generator.flow).has(task.name) ? <span className="muted">Startet über die Abfolge</span>
        : <label><input type="checkbox" checked={task.autostart} disabled={busy} onChange={event => change({ ...task, autostart: event.target.checked })} /> Selbst starten</label>)}
      {rtos && task.kind === "cyclic" && <label title="Startet den ESP neu, wenn der Task hängen bleibt"><input type="checkbox" checked={task.watchdog} disabled={busy} onChange={event => change({ ...task, watchdog: event.target.checked })} /> Watchdog</label>}
      {children}
    </div>
  </>;
}

/** Suggestions for the cycle time; one list serves all fields of a page. */
export const CycleTimes = () => <datalist id="cycle-times">{cycles.map(value => <option key={value} value={value} />)}</datalist>;

export function ResourcesCard({ generator, set, busy }: { generator: Generator; set(next: Partial<Generator>): void; busy: boolean }) {
  const { resources } = generator;
  const update = (index: number, next: Resource | undefined) => set({ resources: replaceAt(resources, index, next) });
  return <section className="card">
    <div className="card-head"><h2>Gemeinsame Ressourcen</h2></div>
    <p className="muted">Mutex: nur ein Task gleichzeitig. Semaphor: ein Signal. Queue: Werte von Task zu Task weitergeben.</p>
    <div className="pin-tools">{(Object.keys(resourceLabels) as ResourceKind[]).map(kind => <button key={kind} disabled={busy} onClick={() => set({ resources: [...resources, { name: freeName(kind, generator), kind, length: 8, type: "int" }] })}>+ {resourceLabels[kind]}</button>)}</div>
    {resources.map((resource, index) => <div className="device-form" key={index}>
      <label>{resourceLabels[resource.kind]} · Name <input value={resource.name} maxLength={15} disabled={busy} onChange={event => update(index, { ...resource, name: event.target.value })} /></label>
      {resource.kind === "queue" && <>
        <label>Datentyp <select value={resource.type} disabled={busy} onChange={event => update(index, { ...resource, type: event.target.value })}>{queueTypes.map(type => <option key={type}>{type}</option>)}</select></label>
        <NumberField label="Plätze" value={resource.length} busy={busy} min={1} max={1024} change={length => update(index, { ...resource, length })} />
      </>}
      <div className="pin-tools"><button className="danger" disabled={busy} onClick={() => update(index, undefined)}>Entfernen</button></div>
    </div>)}
  </section>;
}
