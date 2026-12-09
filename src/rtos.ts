// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// FreeRTOS sketches: every task in a block (file) of its own, and the order in which the tasks start ("Abfolge").
// Pure data and text, so it can be tested without React or Tauri.
import type { Check, Generator, Task } from "./generator.ts";
import { findVariables } from "./variables.ts";

export type TaskStep = { kind: "start" | "stop" | "trigger" | "finished"; tasks: string[] };
export type Step = TaskStep | { kind: "wait"; ms: number } | { kind: "signal"; name: string } | { kind: "repeat" };
export type StepKind = Step["kind"];

export const stepLabels: Record<StepKind, string> = {
  start: "Tasks starten", wait: "Warten", finished: "Warten, bis fertig", signal: "Auf Semaphor warten",
  trigger: "Ereignis auslösen", stop: "Tasks anhalten", repeat: "Ab hier immer wiederholen",
};
export const isTaskStep = (step: Step): step is TaskStep => "tasks" in step;

/** Tasks a step can name. */
export function fitsStep(kind: StepKind, task: Task): boolean {
  return kind === "start" || kind === "trigger" && task.kind === "event" || kind === "finished" && task.kind === "once" || kind === "stop" && task.kind !== "once";
}

/** Reads the steps of a project file; what makes no sense is left out. */
export function readFlow(value: unknown): Step[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): Step[] => {
    switch (entry?.kind) {
      case "start": case "stop": case "trigger": case "finished":
        return [{ kind: entry.kind, tasks: Array.isArray(entry.tasks) ? entry.tasks.filter((name: unknown) => typeof name === "string") : [] }];
      case "wait": return [{ kind: "wait", ms: Number(entry.ms) }];
      case "signal": return [{ kind: "signal", name: String(entry.name ?? "") }];
      case "repeat": return [{ kind: "repeat" }];
      default: return [];
    }
  });
}

const tasksIn = (flow: Step[], kind: TaskStep["kind"]) => new Set(flow.flatMap(step => step.kind === kind ? step.tasks : []));
/** Tasks the flow starts; they no longer start by themselves. */
export const startedByFlow = (flow: Step[]) => tasksIn(flow, "start");
/** Tasks the flow halts for a while. */
export const haltedByFlow = (flow: Step[]) => tasksIn(flow, "stop");

/** Everything wrong with the flow and the links between tasks. */
export function checkFlow({ tasks, resources, flow, rtos }: Generator, hasTasks: boolean): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!hasTasks) {
    if (flow.length) errors.push("Die Abfolge gibt es nur auf ESP32-Boards.");
    return { errors, warnings };
  }
  const named = new Map(tasks.map(task => [task.name, task]));

  flow.forEach((step, index) => {
    const what = `Abfolge, Schritt ${index + 1}`;
    if (isTaskStep(step)) {
      if (!step.tasks.length) errors.push(`${what}: Wähle einen Task.`);
      for (const name of step.tasks) {
        const task = named.get(name);
        if (!task) errors.push(`${what}: Den Task «${name}» gibt es nicht.`);
        else if (!fitsStep(step.kind, task)) errors.push(`${what}: «${name}» passt nicht. ${step.kind === "trigger" ? "Auslösen lassen sich nur Ereignis-Tasks."
          : step.kind === "finished" ? "Fertig werden nur einmalige Tasks." : "Einmalige Tasks lassen sich nicht anhalten."}`);
      }
    } else if (step.kind === "wait") {
      if (!Number.isInteger(step.ms) || step.ms < 1 || step.ms > 3600000) errors.push(`${what}: Die Wartezeit muss 1 bis 3 600 000 ms sein.`);
    } else if (step.kind === "signal") {
      if (!resources.some(resource => resource.kind === "semaphore" && resource.name === step.name)) errors.push(`${what}: Wähle einen Semaphor.`);
    }
  });

  const repeat = flow.findIndex(step => step.kind === "repeat");
  if (repeat >= 0) {
    const repeated = flow.slice(repeat + 1);
    if (repeated.some(step => step.kind === "repeat")) errors.push("Abfolge: «Ab hier immer wiederholen» darf nur einmal vorkommen.");
    else if (!repeated.length) errors.push("Abfolge: Nach «Ab hier immer wiederholen» fehlt ein Schritt.");
    else if (!repeated.some(step => step.kind === "wait" || step.kind === "finished" || step.kind === "signal")) {
      warnings.push("Abfolge: Die Wiederholung wartet nirgends und läuft darum ununterbrochen. Füge einen Warte-Schritt ein.");
    }
  }

  for (const task of tasks) {
    if (!task.next) continue;
    const next = named.get(task.next);
    if (!next || next.kind !== "event") errors.push(`Task «${task.name}»: «Danach auslösen» braucht einen Ereignis-Task.`);
    else {
      const seen = new Set<string>();
      for (let name: string | undefined = task.next; name && !seen.has(name); name = named.get(name)?.next) seen.add(name);
      if (seen.has(task.name)) warnings.push(`Task «${task.name}» löst sich über «Danach auslösen» immer wieder selbst aus.`);
    }
  }
  if (rtos) {
    const started = startedByFlow(flow);
    const files = new Set<string>();
    for (const task of tasks) {
      if (!task.autostart && !started.has(task.name)) warnings.push(`Task «${task.name}» kommt in der Abfolge nicht vor und startet nicht von selbst.`);
      const file = task.name.toLowerCase();
      // Windows takes both names for the same file. Exact doubles are reported elsewhere.
      if (files.has(file) && !tasks.some(other => other !== task && other.name === task.name)) errors.push(`«${task.name}» unterscheidet sich von einem anderen Task nur durch Gross- und Kleinschreibung.`);
      files.add(file);
    }
  }
  return { errors, warnings };
}

/** C++ of the flow for the namespace of the generated header; empty without steps. */
export function flowCode(flow: Step[]): string[] {
  if (!flow.length) return [];
  const halted = haltedByFlow(flow);
  const lines = (step: Step): string[] => {
    switch (step.kind) {
      case "start": return step.tasks.flatMap(name => [...(halted.has(name) ? [`${name}_paused = false;`] : []), `${name}_start();`]);
      case "stop": return step.tasks.map(name => `${name}_paused = true;`);
      case "trigger": return step.tasks.map(name => `${name}_trigger();`);
      case "finished": return step.tasks.map(name => `while (${name}_task) vTaskDelay(pdMS_TO_TICKS(10));`);
      case "wait": return [`vTaskDelay(pdMS_TO_TICKS(${step.ms}));`];
      case "signal": return [`${step.name}_take();`];
      case "repeat": return [];
    }
  };
  const repeat = flow.findIndex(step => step.kind === "repeat");
  const once = repeat < 0 ? flow : flow.slice(0, repeat);
  return [
    "",
    "// Die Abfolge: startet die Tasks in der eingestellten Reihenfolge.",
    "inline void run_flow(void *) {",
    ...once.flatMap(lines).map(line => `  ${line}`),
    ...(repeat < 0 ? ["  vTaskDelete(nullptr);"] : [
      "  for (;;) {",
      ...flow.slice(repeat + 1).flatMap(lines).map(line => `    ${line}`),
      // Even a repetition without any waiting leaves time for the other tasks.
      "    vTaskDelay(1);",
      "  }"]),
    "}",
    "",
    "// OpenMCI ruft das am Anfang von loop() auf, also sobald setup() fertig ist.",
    "inline void begin_flow() {",
    "  static bool started = false;",
    "  if (started) return;",
    "  started = true;",
    '  xTaskCreatePinnedToCore(run_flow, "abfolge", 3072, nullptr, 2, nullptr, tskNO_AFFINITY);',
    "}",
  ];
}

// Blocks

export const blockFile = (task: string) => `task_${task}.ino`;

/** Text of a new block. */
export function blockStub(task: Task): string {
  const when = task.kind === "cyclic" ? "Läuft immer wieder im Takt, ohne delay()."
    : task.kind === "event" ? `Läuft, wenn ihn jemand auslöst: core_studio::${task.name}_trigger();` : "Läuft nach dem Start genau einmal durch.";
  return `// Task «${task.name}»\n// ${when}\n// Variablen über der Funktion behalten ihren Wert.\n\nvoid ${task.name}() {\n  \n}\n`;
}

/** Start of a new FreeRTOS sketch: the shared part, one task and its block. */
export function rtosStart(): { source: string; generator: Pick<Generator, "rtos" | "tasks" | "flow">; blocks: Record<string, string> } {
  const task: Task = { name: "beispiel", kind: "cyclic", period: 1000, priority: 1, stack: 4096, core: -1, watchdog: false, autostart: false };
  return {
    source: `// Gemeinsam: Was hier steht, sehen alle Tasks.

void setup() {
  Serial.begin(115200);
}

void loop() {
  // Die Arbeit machen die Tasks.
  vTaskDelete(nullptr);
}
`,
    generator: { rtos: true, tasks: [task], flow: [{ kind: "start", tasks: [task.name] }] },
    blocks: { [blockFile(task.name)]: blockStub(task).replace("{\n  \n}", '{\n  Serial.println("Der Task laeuft");\n}') },
  };
}

/** Adds a task and lets the flow start it. */
export function addTask(generator: Generator, task: Task): Generator {
  const at = generator.flow.findIndex(step => step.kind === "start");
  const flow: Step[] = at < 0 ? [{ kind: "start", tasks: [task.name] }, ...generator.flow]
    : generator.flow.map((step, index) => index === at && isTaskStep(step) ? { ...step, tasks: [...step.tasks, task.name] } : step);
  return { ...generator, tasks: [...generator.tasks, task], flow };
}

export function removeTask(generator: Generator, name: string): Generator {
  return {
    ...generator,
    tasks: generator.tasks.filter(task => task.name !== name).map(({ next, ...task }) => next && next !== name ? { ...task, next } : task),
    flow: generator.flow.flatMap((step): Step[] => {
      if (!isTaskStep(step) || !step.tasks.includes(name)) return [step];
      const tasks = step.tasks.filter(entry => entry !== name);
      return tasks.length ? [{ ...step, tasks }] : [];
    }),
  };
}

export function renameTask(generator: Generator, from: string, to: string): Generator {
  const changed = (name: string) => name === from ? to : name;
  return {
    ...generator,
    tasks: generator.tasks.map(task => ({ ...task, name: changed(task.name), ...(task.next ? { next: changed(task.next) } : {}) })),
    flow: generator.flow.map(step => isTaskStep(step) ? { ...step, tasks: step.tasks.map(changed) } : step),
  };
}

/** Renames the function of a task and everything OpenMCI made for it. Other words stay. */
export function renameInCode(text: string, from: string, to: string): string {
  return text
    .replace(new RegExp(`\\b(void\\s+)${from}(\\s*\\()`, "g"), `$1${to}$2`)
    .replace(new RegExp(`\\b(core_studio\\s*::\\s*)${from}_(start|trigger_isr|trigger|task)\\b`, "g"), `$1${to}_$2`)
    .replace(`// Task «${from}»`, `// Task «${to}»`);
}

/** Global variables that more than one block declares. Arduino puts the blocks into one text, so they collide. */
export function doubleNames(files: { name: string; text: string }[]): string[] {
  const owners = new Map<string, Set<string>>();
  for (const { name, text } of files) for (const variable of findVariables(name, text)) {
    const plain = /[A-Za-z_]\w*/.exec(variable.name)?.[0];
    if (plain) owners.set(plain, (owners.get(plain) ?? new Set()).add(name));
  }
  return [...owners].filter(([, where]) => where.size > 1).map(([name, where]) => `Die Variable «${name}» gibt es in ${[...where].join(" und ")}. Gib ihr verschiedene Namen, oder lege sie einmal unter «Gemeinsam» an.`);
}

/**
 * The sketch as one text, the way Arduino CLI puts it together: the main sketch, then all blocks by name.
 * Headers of OpenMCI are put in their place, so the text compiles on its own.
 */
export function wholeSketch(main: string, headers: Record<string, string>, blocks: { name: string; text: string }[]): string {
  const used = new Set<string>();
  const inline = (text: string): string => text.replace(/\r\n/g, "\n").split("\n").flatMap(line => {
    const file = /^\s*#include\s+"([^"]+)"/.exec(line)?.[1];
    if (!file || !headers[file]) return line.trim() === "#pragma once" ? [] : [line];
    if (used.has(file)) return [];
    used.add(file);
    return [`// ----- ${file} -----`, inline(headers[file]).trim(), `// ----- Ende ${file} -----`];
  }).join("\n");
  const sorted = [...blocks].sort((a, b) => a.name < b.name ? -1 : 1);
  return [inline(main.replace(/^﻿/, "")).trim(),
    ...sorted.map(block => `// ===== ${block.name} =====\n${inline(block.text.replace(/^﻿/, "")).trim()}`)].join("\n\n") + "\n";
}
