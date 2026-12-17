// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type Ref, type RefObject } from "react";
import type { EditorActions } from "../editor";
import type { Generated } from "../generated";
import { nameProblem, taskLabels, type Generator, type Task, type TaskKind } from "../generator";
import { applyHooks } from "../hooks";
import type { BoardProfile } from "../project";
import { doubleNames, fitsStep, isTaskStep, startedByFlow, stepLabels, wholeSketch, type Step, type StepKind } from "../rtos";
import { foundLabels, type Found } from "../rtos-scan";
import { fileName } from "../tabs";
import { Icon } from "../ui/icons";
import { CycleTimes, ResourcesCard, TaskFields } from "../ui/TaskFields";

export type RtosTab = "blocks" | "flow" | "code" | "text";
export const rtosTabs: [RtosTab, string, string][] = [
  ["blocks", "Blöcke", "Jeder Task in einem eigenen Block"], ["flow", "Abfolge", "In welcher Reihenfolge die Tasks starten"],
  ["code", "Gesamtcode", "Alle Blöcke zusammen, so wie sie kompiliert werden"], ["text", "Text", "Der normale Editor mit allen Dateien"],
];
export type Block = { name: string; path: string; text: string; dirty: boolean };
/** Place to show; a new `id` asks for it again. */
export type BlockFocus = { path: string; row?: number; column: number; id: number };

type Props = {
  tab: RtosTab; generator: Generator; set(next: Partial<Generator>): void; board: BoardProfile; result: Generated; busy: boolean;
  main: Block; mainActions: RefObject<EditorActions | null>;
  /** Blocks that exist, by task name. */
  blocks: Record<string, Block>;
  editor(path: string, actions: Ref<EditorActions>): ReactNode;
  focus?: BlockFocus;
  add(kind: TaskKind): void; rename(task: Task, name: string): void; remove(task: Task): void;
  /** Makes the missing block of a task. */
  create(task: Task): void;
  setStatus(text: string): void;
  /** Tasks written by hand beside those of OpenMCI. */
  found: Found;
  openAt(path: string, line: number): void;
};

export const hues = [211, 150, 32, 280, 350, 180, 55, 320];
const colour = (generator: Generator, name: string) => {
  const at = generator.tasks.findIndex(task => task.name === name);
  return { "--task": at < 0 ? "var(--danger)" : `hsl(${hues[at % hues.length]} 65% 50%)` } as CSSProperties;
};
const rhythm = (task: Task) => task.kind === "cyclic" ? `alle ${task.period} ms` : task.kind === "event" ? "auf Ereignis" : "einmalig";

/** A FreeRTOS sketch: its tasks as blocks, their order, or all of it as one text. */
export function RtosView(props: Props) {
  const { tab, generator, result, main, blocks } = props;
  const parts = [main, ...Object.values(blocks)];
  const doubles = useMemo(() => doubleNames(parts), [JSON.stringify(parts)]);
  const warnings = [...props.board.id ? result.warnings : [], ...doubles];
  return <div className="rtos-view">
    {props.board.id && result.errors.length > 0 && <div className="callout danger" role="alert"><Icon name="alert" size={16} /><ul>{result.errors.map(text => <li key={text}>{text}</li>)}</ul></div>}
    {warnings.length > 0 && <div className="callout warn"><Icon name="alert" size={16} /><ul>{warnings.map(text => <li key={text}>{text}</li>)}</ul></div>}
    {!props.board.id && <p className="callout warn">Wähle zuerst ein ESP32-Board für diesen Sketch. Erst dann erzeugt OpenMCI den Code der Tasks.</p>}
    {tab === "blocks" && <Blocks {...props} />}
    {tab === "flow" && <><Flow {...props} /><ResourcesCard generator={generator} set={props.set} busy={props.busy} /></>}
    {tab === "code" && <WholeCode {...props} />}
    <CycleTimes />
  </div>;
}

// Blocks

function Blocks({ generator, set, board, busy, main, mainActions, blocks, editor, focus, add, rename, remove, create, found, openAt }: Props) {
  return <div className="block-grid">
    <BlockCard block={main} focus={focus} actions={mainActions} editor={editor} head={<>
      <strong className="block-name">Gemeinsam</strong><span className="muted">{main.name} · setup() und alles, was alle Tasks sehen</span></>} />
    {generator.tasks.map(task => <BlockCard key={task.name} block={blocks[task.name]} focus={focus} editor={editor} colour={colour(generator, task.name)}
      head={<>
        <TaskName task={task} generator={generator} busy={busy} rename={rename} />
        <span className="muted">{taskLabels[task.kind]}</span>
      </>}
      tools={<button className="icon-btn" disabled={busy} title="Task löschen" aria-label={`Task ${task.name} löschen`} onClick={() => remove(task)}><Icon name="trash" size={15} /></button>}
      settings={<details className="block-settings">
        <summary>{rhythm(task)} · Priorität {task.priority}{task.core >= 0 && ` · Kern ${task.core}`}{task.next && ` · löst ${task.next} aus`}</summary>
        <div className="device-form"><TaskFields task={task} generator={generator} board={board} busy={busy}
          change={next => set({ tasks: generator.tasks.map(other => other.name === task.name ? next : other) })} /></div>
      </details>}
      missing={<p className="panel-empty">Dieser Task hat noch keinen eigenen Block. <button disabled={busy} onClick={() => create(task)}>Block anlegen</button></p>} />)}
    {found.tasks.map(({ id, kind, path, line }) => <section key={id} className="block-card">
      <header className="block-head"><strong className="block-name" translate="no">{id}</strong><span className="muted">{foundLabels[kind]}</span></header>
      <p className="panel-empty">Diesen Task startet dein eigener Code. <button disabled={busy} onClick={() => openAt(path, line)}>In {fileName(path)} zeigen</button></p>
    </section>)}
    <section className="block-add">
      <h2>Neuer Task</h2>
      {([["cyclic", "Läuft immer wieder, zum Beispiel alle 100 ms"], ["event", "Wartet, bis ihn jemand auslöst"], ["once", "Läuft einmal durch und ist dann fertig"]] as [TaskKind, string][])
        .map(([kind, text]) => <button key={kind} disabled={busy} onClick={() => add(kind)}><strong>+ {taskLabels[kind]}</strong><span className="muted">{text}</span></button>)}
    </section>
  </div>;
}

export function BlockCard({ block, focus, actions, editor, colour, head, tools, settings, missing }: {
  block: Block | undefined; focus?: BlockFocus; actions?: RefObject<EditorActions | null>; editor: Props["editor"];
  colour?: CSSProperties; head: ReactNode; tools?: ReactNode; settings?: ReactNode; missing?: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const own = useRef<EditorActions>(null);
  const [wide, setWide] = useState(false);
  const using = actions ?? own;
  const wanted = focus && focus.path === block?.path ? focus : undefined;
  useEffect(() => {
    if (!wanted) return;
    card.current?.scrollIntoView({ block: "nearest" });
    if (wanted.row) using.current?.jump(wanted.row, wanted.column);
  }, [wanted?.id, !block]);
  return <section ref={card} className="block-card" data-wide={wide} data-shared={!colour} style={colour}>
    <header className="block-head">
      {head}{block?.dirty && <span className="dirty-dot" aria-label="ungespeichert" />}
      <span className="editor-head-spacer" />
      <button className="icon-btn" aria-pressed={wide} title={wide ? "Verkleinern" : "Vergrössern"} aria-label={wide ? "Verkleinern" : "Vergrössern"} onClick={() => setWide(!wide)}><Icon name={wide ? "chevronUp" : "popOut"} size={15} /></button>
      {tools}
    </header>
    {settings}
    <div className="block-editor">{block ? editor(block.path, using) : missing}</div>
  </section>;
}

/** Name of a task; it changes with Enter or by leaving the field. */
function TaskName({ task, generator, busy, rename }: { task: Task; generator: Generator; busy: boolean; rename: Props["rename"] }) {
  const [name, setName] = useState(task.name);
  useEffect(() => setName(task.name), [task.name, busy]);
  const others = [...generator.tasks.filter(other => other.name !== task.name), ...generator.interfaces, ...generator.resources].map(entry => entry.name);
  const problem = name === task.name ? undefined : nameProblem(name, others);
  return <input className="block-name" aria-label="Name des Tasks" aria-invalid={!!problem} title={problem ?? "Name des Tasks und seiner Funktion"} value={name} maxLength={15} size={Math.max(name.length, 4)} disabled={busy}
    onChange={event => setName(event.target.value)}
    onBlur={() => { if (problem) setName(task.name); else if (name !== task.name) rename(task, name); }}
    onKeyDown={event => {
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") setName(task.name);
    }} />;
}

// Flow

const stepIcons: Record<StepKind, "play" | "clock" | "check" | "antenna" | "bolt" | "panel" | "refresh"> = {
  start: "play", wait: "clock", finished: "check", signal: "antenna", trigger: "bolt", stop: "panel", repeat: "refresh",
};
const kinds = Object.keys(stepLabels) as StepKind[];

function Flow({ generator, set, busy }: Props) {
  const { flow, tasks, resources } = generator;
  const [dragged, setDragged] = useState<number>();
  const [over, setOver] = useState<number>();
  const started = startedByFlow(flow);
  const early = tasks.filter(task => task.autostart && !started.has(task.name));
  const repeat = flow.findIndex(step => step.kind === "repeat");
  const semaphores = resources.filter(resource => resource.kind === "semaphore");
  const change = (index: number, next: Step) => set({ flow: flow.map((step, at) => at === index ? next : step) });
  const drop = (index: number) => set({ flow: flow.filter((_, at) => at !== index) });
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= flow.length) return;
    const next = [...flow];
    next.splice(to, 0, ...next.splice(from, 1));
    set({ flow: next });
  }
  const endDrag = () => { setDragged(undefined); setOver(undefined); };
  function append(kind: StepKind) {
    const fits = tasks.filter(task => fitsStep(kind, task));
    const step: Step = kind === "wait" ? { kind, ms: 1000 } : kind === "signal" ? { kind, name: semaphores[0]?.name ?? "" } : kind === "repeat" ? { kind }
      : { kind, tasks: fits.length === 1 ? [fits[0].name] : [] };
    set({ flow: [...flow, step] });
  }
  const chip = (name: string, remove?: () => void) => {
    const task = tasks.find(entry => entry.name === name);
    return <span key={name} className="task-chip" style={colour(generator, name)}><strong translate="no">{name}</strong>{task && <span className="muted">{rhythm(task)}{task.next && ` → ${task.next}`}</span>}
      {remove && <button disabled={busy} aria-label={`${name} entfernen`} title="Entfernen" onClick={remove}>×</button>}</span>;
  };
  function content(step: Step, index: number) {
    if (isTaskStep(step)) {
      const rest = tasks.filter(task => fitsStep(step.kind, task) && !step.tasks.includes(task.name));
      return <div className="flow-tasks">
        {step.tasks.map(name => chip(name, () => change(index, { ...step, tasks: step.tasks.filter(entry => entry !== name) })))}
        {rest.length > 0 && <select aria-label="Task hinzufügen" value="" disabled={busy} onChange={event => change(index, { ...step, tasks: [...step.tasks, event.target.value] })}>
          <option value="">{step.tasks.length ? "+ gleichzeitig" : "Task wählen"}</option>
          {rest.map(task => <option key={task.name} value={task.name}>{task.name}</option>)}
        </select>}
        {!rest.length && !step.tasks.length && <span className="muted">{step.kind === "trigger" ? "Lege zuerst einen Ereignis-Task an." : step.kind === "finished" ? "Lege zuerst einen einmaligen Task an." : "Lege zuerst einen Task an."}</span>}
      </div>;
    }
    if (step.kind === "wait") return <label className="flow-wait"><input type="number" min={1} aria-label="Wartezeit in Millisekunden" value={Number.isFinite(step.ms) ? step.ms : ""} disabled={busy} onChange={event => change(index, { kind: "wait", ms: event.target.valueAsNumber })} /> ms</label>;
    if (step.kind === "signal") return semaphores.length ? <select aria-label="Semaphor" value={step.name} disabled={busy} onChange={event => change(index, { kind: "signal", name: event.target.value })}>
      {!semaphores.some(entry => entry.name === step.name) && <option value={step.name}>Semaphor wählen</option>}
      {semaphores.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
    </select> : <span className="muted">Lege unten zuerst einen Semaphor an.</span>;
    return null;
  }
  return <section className="card">
    <div className="card-head"><h2>Abfolge</h2></div>
    <p className="muted">Von oben nach unten. Ziehe die Schritte am Griff in eine andere Reihenfolge. Ein gestarteter Task läuft neben allen anderen weiter.</p>
    <ol className="flow">
      <li className="flow-node"><Icon name="plug" size={16} /><span><strong>Einschalten</strong> <span className="muted">setup() läuft</span></span>
        {early.length > 0 && <div className="flow-tasks"><span className="muted">Starten schon vor setup():</span>{early.map(task => chip(task.name))}</div>}</li>
      {flow.map((step, index) => <li key={index} className="flow-step" data-kind={step.kind} data-repeated={repeat >= 0 && index > repeat} data-dragged={dragged === index} data-over={over === index && dragged !== index}
        onDragOver={(event: DragEvent) => { if (dragged === undefined) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(index); }}
        onDrop={event => { event.preventDefault(); if (dragged !== undefined) move(dragged, index); endDrag(); }}>
        <span className="flow-grip" draggable={!busy} title="Ziehen" aria-hidden="true" onDragEnd={endDrag}
          onDragStart={event => { event.dataTransfer.setData("text/plain", stepLabels[step.kind]); event.dataTransfer.effectAllowed = "move"; setDragged(index); }}>⠿</span>
        <Icon name={stepIcons[step.kind]} size={16} />
        <strong className="flow-label">{stepLabels[step.kind]}</strong>
        {content(step, index)}
        <span className="editor-head-spacer" />
        <button className="icon-btn" disabled={busy || !index} title="Nach oben" aria-label={`Schritt ${index + 1} nach oben`} onClick={() => move(index, index - 1)}><Icon name="chevronUp" size={15} /></button>
        <button className="icon-btn" disabled={busy || index === flow.length - 1} title="Nach unten" aria-label={`Schritt ${index + 1} nach unten`} onClick={() => move(index, index + 1)}><Icon name="chevronDown" size={15} /></button>
        <button className="icon-btn" disabled={busy} title="Schritt entfernen" aria-label={`Schritt ${index + 1} entfernen`} onClick={() => drop(index)}><Icon name="close" size={15} /></button>
      </li>)}
      <li className="flow-node" data-end="true">{repeat >= 0 ? <><Icon name="refresh" size={16} /><span className="muted">Zurück zu «{stepLabels.repeat}»</span></>
        : <><Icon name="check" size={16} /><span className="muted">{flow.length ? "Ende der Abfolge. Gestartete Tasks laufen weiter." : "Noch keine Schritte. Füge unten den ersten ein."}</span></>}</li>
    </ol>
    <div className="pin-tools">{kinds.map(kind => <button key={kind} disabled={busy || kind === "repeat" && repeat >= 0} onClick={() => append(kind)}><Icon name={stepIcons[kind]} size={14} />{stepLabels[kind]}</button>)}</div>
  </section>;
}

// The whole sketch as one text

function WholeCode({ main, blocks, result, setStatus }: Props) {
  let start = main.text;
  // Until the next save the lines that bring in the generated code may be missing.
  try { start = applyHooks(start, result.hooks); } catch { /* shown as a problem when saving */ }
  const text = wholeSketch(start, result.files, Object.values(blocks));
  return <section className="card whole-code">
    <div className="card-head"><h2>Gesamtcode</h2>
      <button onClick={() => void navigator.clipboard.writeText(text).then(() => setStatus("Gesamtcode kopiert"), error => setStatus(String(error)))}><Icon name="copy" size={15} />Kopieren</button></div>
    <p className="muted">So fügt OpenMCI deine Blöcke vor dem Kompilieren zu einem normalen Programm zusammen. Zum Ansehen und Kopieren; ändern kannst du den Code in den Blöcken.</p>
    <pre className="code-preview">{text}</pre>
  </section>;
}
