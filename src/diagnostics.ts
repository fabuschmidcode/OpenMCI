// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

export type Diagnostic = { index: number; row: number; column: number; message: string;
  /** Full path as the compiler names it. */
  file: string };

/** Last part of a path, whatever separator the tool used. */
const base = (path: string) => path.split(/[\\/]/).at(-1);

/** Compiler errors in the given source files of the sketch, as `file:row:column: error: text`. */
export function parseDiagnostics(log: string, files: string | string[] | undefined): Diagnostic[] {
  const names = new Set((typeof files === "string" ? [files] : files ?? []).map(base));
  return log.split(/\r?\n/).flatMap((line, index) => {
    const match = /^(.*):(\d+):(\d+):\s*(?:fatal )?error:\s*(.*)$/.exec(line);
    if (!match || !names.has(base(match[1]))) return [];
    return [{ index, file: match[1], row: Number(match[2]), column: Number(match[3]), message: match[4] }];
  });
}
