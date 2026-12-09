// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads the memory use from the output of Arduino CLI (German or English) and ESP-IDF.

export type Memory = { used: number; total: number };
export type MemoryUse = { flash?: Memory; ram?: Memory };

const number = (text: string) => text.startsWith("0x") ? Number(text) : Number(text.replace(/[^\d]/g, ""));
// Thousands may be separated, depending on the language of the tool.
const digits = "(\\d[\\d.,'’\\u00a0 ]*)";

function find(log: string, patterns: RegExp[]): Memory | undefined {
  for (const pattern of patterns) {
    const matches = [...log.matchAll(pattern)];
    const match = matches.at(-1);
    if (!match) continue;
    const used = number(match[1]);
    const total = number(match[2]);
    if (total > 0) return { used, total };
  }
  return undefined;
}

/** The last build in the log counts. */
export function memoryUse(log: string): MemoryUse {
  return {
    flash: find(log, [
      new RegExp(`Sketch verwendet ${digits} ?Bytes[^\\n]*?Maximum sind ${digits} ?Bytes`, "g"),
      new RegExp(`Sketch uses ${digits} ?bytes[^\\n]*?Maximum is ${digits} ?bytes`, "g"),
      // ESP-IDF tells only the size of the program, in hexadecimal.
      /binary size (0x[0-9a-f]+) bytes\. Smallest app partition is (0x[0-9a-f]+) bytes/gi,
    ]),
    ram: find(log, [
      new RegExp(`Globale Variablen verwenden ${digits} ?Bytes[^\\n]*?Maximum sind ${digits} ?Bytes`, "g"),
      new RegExp(`Global variables use ${digits} ?bytes[^\\n]*?Maximum is ${digits} ?bytes`, "g"),
    ]),
  };
}

export const percent = ({ used, total }: Memory) => Math.round(used / total * 100);
export const kilobytes = (bytes: number) => bytes < 10240 ? `${(bytes / 1024).toFixed(1).replace(".", ",")} KB` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(2).replace(".", ",")} MB`;
