// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { showPath, sortVersions } from "./library";
import type { ProjectGroup } from "./project";
import { diffLines, diffSummary, type DiffLine } from "./text-diff";

/** One side of a comparison. `version` "" is the current state, `NONE` stands for "not there". */
export type Side = { project: string; sketch: string; version: string };
export const NONE = "@leer";

/** Shows changed lines with two lines of context; long unchanged stretches are folded unless `full`. */
export function DiffView({ lines, full }: { lines: DiffLine[]; full?: boolean }) {
  const keep = new Set<number>();
  lines.forEach((line, index) => {
    if (line.kind !== "same") for (let near = index - 2; near <= index + 2; near++) keep.add(near);
  });
  const rows: (DiffLine | number)[] = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (full || keep.has(index)) {
      if (skipped) rows.push(skipped);
      skipped = 0;
      rows.push(line);
    } else skipped++;
  });
  if (skipped) rows.push(skipped);
  return <pre className="diff-view">{rows.map((row, index) => typeof row === "number"
    ? <div key={index} className="diff-fold">… {row} unveränderte Zeilen …</div>
    : <div key={index} className={`diff-${row.kind}`}>
      <span className="diff-no">{row.old ?? ""}</span><span className="diff-no">{row.new ?? ""}</span>
      {row.kind === "add" ? "+ " : row.kind === "del" ? "− " : "  "}{row.text}
    </div>)}</pre>;
}

const label = (side: Side) => `${side.sketch} (${side.version === NONE ? "nicht vorhanden" : side.version || "aktuell"})`;

function SidePicker({ title, side, groups, change }: { title: string; side: Side; groups: ProjectGroup[]; change(next: Side): void }) {
  const group = groups.find(entry => entry.name === side.project);
  const sketches = group?.targets.map(target => target.name) ?? [];
  // A sketch that was removed since still shows up for its old versions.
  if (side.sketch && !sketches.includes(side.sketch)) sketches.push(side.sketch);
  return <fieldset className="compare-side">
    <legend>{title}</legend>
    <select aria-label={`${title}: Projekt`} value={side.project} onChange={event => {
      const next = groups.find(entry => entry.name === event.target.value);
      const sketch = next?.targets.some(target => target.name === side.sketch) ? side.sketch : next?.targets[0]?.name ?? "";
      change({ project: event.target.value, sketch, version: "" });
    }}>
      {groups.map(entry => <option key={entry.name} value={entry.name}>{showPath(entry.name)}</option>)}
    </select>
    <select aria-label={`${title}: Sketch`} value={side.sketch} onChange={event => change({ ...side, sketch: event.target.value })}>
      {sketches.map(name => <option key={name}>{name}</option>)}
    </select>
    <select aria-label={`${title}: Stand`} value={side.version} onChange={event => change({ ...side, version: event.target.value })}>
      <option value="">Aktueller Stand</option>
      {sortVersions(group?.versions ?? []).map(name => <option key={name} value={name}>Version {name}</option>)}
      {side.version === NONE && <option value={NONE}>Nicht vorhanden</option>}
    </select>
  </fieldset>;
}

/** Compares two sketches line by line: any sketch of any project, as it is now or as it was in a version. */
export function Comparer({ groups, sides, change, current, refresh }: {
  groups: ProjectGroup[];
  sides: [Side, Side];
  change(next: [Side, Side]): void;
  /** Current source of a sketch, including unsaved editor changes if it is open. */
  current(path: string): Promise<string>;
  /** Changes whenever files or versions may have changed. */
  refresh: number;
}) {
  const [result, setResult] = useState<{ lines: DiffLine[]; error?: string }>();
  const [full, setFull] = useState(false);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(sides);

  async function load(side: Side) {
    if (side.version === NONE || !side.sketch) return "";
    if (side.version) return invoke<string>("version_source", { group: side.project, version: side.version, target: side.sketch });
    const target = groups.find(entry => entry.name === side.project)?.targets.find(entry => entry.name === side.sketch);
    return target ? current(target.path) : "";
  }

  useEffect(() => {
    let stale = false;
    Promise.all(sides.map(load))
      .then(([before, after]) => { if (!stale) setResult({ lines: diffLines(before, after) }); })
      .catch(reason => { if (!stale) setResult({ lines: [], error: String(reason) }); });
    return () => { stale = true; };
  }, [key, refresh, again]);

  const summary = result && diffSummary(result.lines);
  const equal = summary && summary.added + summary.removed === 0;
  return <>
    <div className="compare-sides">
      <SidePicker title="Vorher / links" side={sides[0]} groups={groups} change={next => change([next, sides[1]])} />
      <button className="icon-btn" title="Seiten tauschen" aria-label="Seiten tauschen" onClick={() => change([sides[1], sides[0]])}>⇄</button>
      <SidePicker title="Nachher / rechts" side={sides[1]} groups={groups} change={next => change([sides[0], next])} />
    </div>
    {result?.error && <p role="alert" className="callout danger">{result.error}</p>}
    {result && !result.error && summary && <>
      <div className="pin-tools compare-summary" role="status">
        <span>{label(sides[0])} → {label(sides[1])} · {equal ? "kein Unterschied in der Hauptdatei"
          : <><span className="plus">+{summary.added}</span> <span className="minus">−{summary.removed}</span> Zeilen</>}</span>
        <label className="compare-full"><input type="checkbox" checked={full} onChange={event => setFull(event.target.checked)} />Ganze Datei zeigen</label>
        <button className="ghost" title="Dateien neu einlesen" onClick={() => setAgain(value => value + 1)}>Neu vergleichen</button>
      </div>
      {(!equal || full) && <DiffView lines={result.lines} full={full} />}
    </>}
  </>;
}
