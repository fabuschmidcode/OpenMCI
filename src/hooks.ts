// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// The few lines in the main sketch that bring in the generated headers.
import { functionStart } from "./pin-code.ts";

const mark = "// OpenMCI: Einbindung";
/** The same mark from before the app was renamed. Sketches may still contain it. */
const oldMark = "// Core Studio: Einbindung";

/** `loop` goes to the start of loop() instead of setup(). */
export type Hook = { file: string; call: string; loop?: boolean };

/** Replaces all hook lines of the sketch by the given ones. Everything else stays as it is. */
export function applyHooks(source: string, hooks: Hook[]): string {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const hasBom = source.startsWith("﻿");
  const before = hasBom ? source.slice(1) : source;
  let body = before.split(newline).filter(line => ![mark, oldMark].some(end => line.trimEnd().endsWith(end))).join(newline);
  for (const name of ["loop", "setup"]) {
    const calls = hooks.filter(hook => (hook.loop ? "loop" : "setup") === name);
    if (!calls.length) continue;
    const position = functionStart(body, name);
    const rest = body.slice(position);
    body = body.slice(0, position) + calls.map(hook => `${newline}  ${hook.call} ${mark}`).join("") + (rest.startsWith(newline) ? "" : newline) + rest;
  }
  body = [...new Set(hooks.map(hook => hook.file))].map(file => `#include "${file}" ${mark}${newline}`).join("") + body;
  return (hasBom ? "﻿" : "") + body;
}
