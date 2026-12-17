// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// A FreeRTOS program written by hand, shown like one made of blocks. The code itself stays as it is:
// every block is a piece of the open file, and a setting changes the number at its place in the code.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import type { EditorActions } from "../editor";
import { changeNumber, foundLabels, foundResourceLabels, functionsIn, splitFile, summary, type Found, type FoundNumber, type FoundTask, type Piece, type SourceText } from "../rtos-scan";
import { fileName } from "../tabs";
import { Icon } from "../ui/icons";
import { BlockCard, hues, type RtosTab } from "./RtosView";

type Props = {
  tab: RtosTab; found: Found;
  /** All files of the program; the one at `path` is open and can be changed. */
  sources: SourceText[]; path: string;
  cores: number; busy: boolean;
  change(text: string): void;
  editor(id: string, text: string, change: (text: string) => void, actions: Ref<EditorActions>): ReactNode;
  /** Shows a place in the normal editor. */
  openAt(path: string, line: number): void;
  /** Opens a file and stays in this view. */
  openFile(path: string): void;
  setStatus(text: string): void;
};

/** Tasks that run the same function share a colour, as they share a block. */
const keyOf = (task: FoundTask) => task.fn || task.id;
export function foundColour(found: Found, id: string): CSSProperties {
  const task = found.tasks.find(entry => entry.id === id);
  const at = task ? [...new Set(found.tasks.map(keyOf))].indexOf(keyOf(task)) : -1;
  return { "--task": at < 0 ? "var(--text-faint)" : `hsl(${hues[at % hues.length]} 65% 50%)` } as CSSProperties;
}
const rhythm = (task: FoundTask) => task.period?.value !== undefined ? `alle ${task.period.value} ms` : foundLabels[task.kind];

export function FoundView(props: Props) {
  const { tab, found } = props;
  return <div className="rtos-view">
    <p className="callout">
      <Icon name="info" size={16} /><span>{`FreeRTOS erkannt: ${summary(found) || "keine Tasks mehr"}. Dein Programm bleibt, wie es ist. Was du hier änderst, steht danach direkt in deinem Code.`}</span></p>
    {found.warnings.length > 0 && <div className="callout warn"><Icon name="alert" size={16} /><ul>{found.warnings.map(text => <li key={text}>{text}</li>)}</ul></div>}
    {tab === "blocks" && <FoundBlocks {...props} />}
    {tab === "flow" && <><FoundFlow {...props} /><Connections {...props} /></>}
    {tab === "code" && <AllFiles {...props} />}
  </div>;
}

// Blocks

function FoundBlocks({ found, sources, path, cores, busy, change, editor, openAt, openFile }: Props) {
  const source = sources.find(entry => entry.path === path)?.text ?? "";
  // The pieces stay the same while you type, so unfinished code cannot tear a block apart. A change from elsewhere splits anew.
  const held = useRef<{ path: string; pieces: Piece[]; titles: string[][]; tasks: FoundTask[]; round: number }>({ path: "", pieces: [], titles: [], tasks: [], round: 0 });
  if (held.current.path !== path || held.current.pieces.map(piece => piece.text).join("") !== source) {
    const pieces = splitFile(path, source, found);
    held.current = { path, pieces, titles: pieces.map(piece => piece.fn ? [] : functionsIn(piece.text)), tasks: found.tasks, round: held.current.round + 1 };
  }
  const { pieces, titles, round } = held.current;
  const write = (index: number, text: string) => {
    pieces[index].text = text;
    change(pieces.map(piece => piece.text).join(""));
  };
  const elsewhere = found.tasks.filter(task => !pieces.some(piece => piece.fn && piece.fn === task.fn));

  const settings = (tasks: FoundTask[]) => tasks.map(task => <details key={task.id} className="block-settings">
    <summary>{tasks.length > 1 && <strong translate="no">{task.id} · </strong>}{rhythm(task)}{task.priority?.value !== undefined && ` · Priorität ${task.priority.value}`}{(task.core?.value ?? -1) >= 0 && ` · Kern ${task.core!.value}`}{task.many && " · mehrfach gestartet"}</summary>
    <div className="device-form">
      {task.period && <CodeNumber label="Alle … ms" at={task.period} busy={busy || task.body?.path !== path} min={1} max={3600000} set={value => change(changeNumber(source, task.period!, value))} />}
      {task.priority && <CodeNumber label="Priorität (0–24)" at={task.priority} busy={busy || task.path !== path} min={0} max={24} set={value => change(changeNumber(source, task.priority!, value))} />}
      {task.stack && <CodeNumber label="Stack (Byte)" at={task.stack} busy={busy || task.path !== path} min={1024} max={65536} set={value => change(changeNumber(source, task.stack!, value))} />}
      {task.core && <label title={locked(task.core)}>CPU-Kern <select value={task.core.value ?? ""} disabled={busy || task.path !== path || !task.core.editable}
        onChange={event => change(changeNumber(source, task.core!, event.target.value === "-1" ? "tskNO_AFFINITY" : event.target.value))}>
        {task.core.value === undefined && <option value="">{task.core.text}</option>}
        <option value={-1}>Egal</option>{Array.from({ length: Math.max(cores, (task.core.value ?? 0) + 1) }, (_, core) => <option key={core} value={core}>Kern {core}</option>)}
      </select></label>}
      <div className="pin-tools"><button onClick={() => openAt(task.path, task.line)}><Icon name="code" size={14} />Start im Code zeigen</button></div>
    </div>
  </details>);

  return <div className="block-grid">
    {pieces.map((piece, index) => {
      if (!piece.fn && !piece.text.replace(/﻿/g, "").trim()) return null;
      const own = piece.fn ? found.tasks.filter(task => task.fn === piece.fn) : [];
      // While its code is unfinished a task may not be found for a moment.
      const tasks = own.length || !piece.fn ? own : held.current.tasks.filter(task => task.fn === piece.fn);
      const id = `${path}#${round}.${index}`;
      return <BlockCard key={id} block={{ name: piece.fn ?? fileName(path), path: id, text: piece.text, dirty: false }} colour={tasks.length ? foundColour(found, tasks[0].id) : undefined}
        editor={(_, actions) => editor(id, piece.text, text => write(index, text), actions)}
        head={piece.fn ? <><strong className="block-name" translate="no">{tasks.length === 1 ? tasks[0].id : piece.fn}</strong><span className="muted">{[...new Set(tasks.map(task => foundLabels[task.kind]))].join(", ")}{tasks.length > 1 && ` · ${tasks.length} Tasks`}</span></>
          : <><strong className="block-name">Gemeinsam</strong><span className="muted" translate="no">{fileName(path)}{titles[index]?.length > 0 && ` · ${titles[index].map(name => `${name}()`).join(", ")}`}</span></>}
        settings={own.length > 0 && <>{settings(own)}</>} />;
    })}
    {elsewhere.map(task => {
      const file = task.body && sources.find(entry => entry.path === task.body!.path);
      const place = task.body ?? task;
      return <BlockCard key={task.id} block={undefined} colour={foundColour(found, task.id)} editor={() => null} settings={settings([task])}
        head={<><strong className="block-name" translate="no">{task.id}</strong><span className="muted">{foundLabels[task.kind]}</span></>}
        missing={<div className="found-preview">
          <div className="pin-tools"><span className="muted" translate="no">{fileName(place.path)}</span>
            {place.path !== path ? <button disabled={busy} onClick={() => openFile(place.path)}>Datei öffnen</button> : <button disabled={busy} onClick={() => openAt(place.path, place.line)}>Im Code zeigen</button>}</div>
          {file && task.body && <pre className="code-preview">{file.text.slice(task.body.from, task.body.to)}</pre>}
        </div>} />;
    })}
  </div>;
}

const locked = (at: FoundNumber) => at.editable ? undefined : `Steht im Code als «${at.text}». Ändere es dort.`;

/** A number of the code. It is written there with Enter or by leaving the field. */
function CodeNumber({ label, at, busy, min, max, set }: { label: string; at: FoundNumber; busy: boolean; min: number; max: number; set(value: string): void }) {
  const shown = at.value === undefined ? "" : String(at.value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const valid = /^\d+$/.test(draft) && Number(draft) >= min && Number(draft) <= max;
  return <label title={locked(at)}>{label} <input type="number" min={min} max={max} value={draft} placeholder={at.text} aria-invalid={draft !== shown && !valid} disabled={busy || !at.editable}
    onChange={event => setDraft(event.target.value)}
    onBlur={() => { if (draft === shown) return; if (valid) set(String(Number(draft))); else setDraft(shown); }}
    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>;
}

// Flow

function Chip({ found, name, openAt }: Pick<Props, "found" | "openAt"> & { name: string }) {
  const task = found.tasks.find(entry => entry.id === name);
  return <span className="task-chip" style={foundColour(found, name)}>
    {task ? <button className="found-link" title="Start im Code zeigen" onClick={() => openAt(task.path, task.line)}><strong translate="no">{name}</strong></button> : <strong translate="no">{name}</strong>}
    {task && <span className="muted">{rhythm(task)}{task.many && " · mehrfach"}</span>}</span>;
}

const stepLabels = { start: "Tasks starten", stop: "Tasks anhalten", resume: "Tasks fortsetzen", wait: "Warten", signal: "Warten auf" } as const;
const stepIcons = { start: "play", stop: "panel", resume: "play", wait: "clock", signal: "antenna" } as const;

function FoundFlow({ found, openAt }: Props) {
  const shown = new Set(found.flow.flatMap(step => "tasks" in step ? step.tasks : []));
  const later = found.tasks.filter(task => !shown.has(task.id));
  return <section className="card">
    <div className="card-head"><h2>Abfolge</h2></div>
    <p className="muted">So startet dein Programm, gelesen aus dem Code. Die Reihenfolge änderst du im Code; der Pfeil rechts führt zur Stelle.</p>
    <ol className="flow">
      <li className="flow-node"><Icon name="plug" size={16} /><span><strong>Einschalten</strong>{found.entry && <> <span className="muted">{`${found.entry} läuft`}</span></>}</span></li>
      {found.flow.map((step, index) => <li key={index} data-kind={step.kind}>
        <Icon name={stepIcons[step.kind]} size={16} />
        <strong className="flow-label">{stepLabels[step.kind]}</strong>
        {"tasks" in step ? <div className="flow-tasks">{step.tasks.map(name => <Chip key={name} found={found} name={name} openAt={openAt} />)}</div> : <code>{step.text}</code>}
        <span className="editor-head-spacer" />
        <button className="icon-btn" title="Im Code zeigen" aria-label={`Schritt ${index + 1} im Code zeigen`} onClick={() => openAt(step.path, step.line)}><Icon name="popOut" size={15} /></button>
      </li>)}
      {later.map(task => <li key={task.id} data-repeated="true">
        <Icon name="clock" size={16} /><strong className="flow-label">Startet später</strong>
        <div className="flow-tasks"><Chip found={found} name={task.id} openAt={openAt} />{task.by && <span className="muted">{`gestartet in ${task.by}()`}</span>}</div>
      </li>)}
      <li className="flow-node" data-end="true"><Icon name={found.loop ? "refresh" : "check"} size={16} /><span className="muted">{found.loop ? "loop() läuft neben den Tasks immer weiter." : "Gestartete Tasks laufen weiter."}</span></li>
    </ol>
  </section>;
}

function Connections({ found, openAt }: Props) {
  if (!found.resources.length && !found.wakes.length) return null;
  const chips = (names: string[]) => names.length ? names.map(name => <Chip key={name} found={found} name={name} openAt={openAt} />) : <span className="muted">–</span>;
  return <section className="card">
    <div className="card-head"><h2>Verbindungen</h2></div>
    <p className="muted">Wer mit wem arbeitet: links, wer etwas hineingibt, rechts, wer darauf wartet. Einen Mutex teilen sich alle, die daneben stehen.</p>
    <ul className="found-links">
      {found.resources.map(resource => <li key={resource.name}>
        {resource.kind !== "mutex" && resource.kind !== "timer" && <div className="flow-tasks">{chips(resource.gives)}</div>}
        {resource.kind !== "mutex" && resource.kind !== "timer" && <span aria-hidden="true">→</span>}
        <button className="found-resource" title="Im Code zeigen" onClick={() => openAt(resource.path, resource.line)}>
          <span className="muted">{foundResourceLabels[resource.kind]}</span><strong translate="no">{resource.name}</strong>{resource.detail && <span className="muted">{resource.detail}</span>}</button>
        <span aria-hidden="true">{resource.kind === "mutex" ? "↔" : "→"}</span>
        <div className="flow-tasks">{chips(resource.takes)}</div>
      </li>)}
      {found.wakes.map(({ from, to }) => <li key={`${from}>${to}`}><div className="flow-tasks">{chips([from])}</div><span aria-hidden="true">→</span><span className="muted">weckt</span><span aria-hidden="true">→</span><div className="flow-tasks">{chips([to])}</div></li>)}
    </ul>
  </section>;
}

// All files

function AllFiles({ sources, setStatus }: Props) {
  const text = sources.length === 1 ? sources[0].text : sources.map(source => `// ===== ${fileName(source.path)} =====\n${source.text.trim()}\n`).join("\n");
  return <section className="card whole-code">
    <div className="card-head"><h2>Gesamtcode</h2>
      <button onClick={() => void navigator.clipboard.writeText(text).then(() => setStatus("Gesamtcode kopiert"), error => setStatus(String(error)))}><Icon name="copy" size={15} />Kopieren</button></div>
    <p className="muted">Alle Dateien deines Programms untereinander, zum Ansehen und Kopieren.</p>
    <pre className="code-preview">{text}</pre>
  </section>;
}
