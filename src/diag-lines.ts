// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads the task and cycle reports of the diagnosis built into a program (see diag.ts).

export type TaskReport = { name: string; state: string; priority: number; core: string; stack: number; load?: number };
export type CycleReport = { name: string; wanted: number; cycle: number; run: number };

const states = ["läuft", "bereit", "wartet", "angehalten", "gelöscht"];

/** Lines meant for OpenMCI rather than for people. */
export const isDiagLine = (line: string) => /^CS_(PIN|OUT|ARMED|TASK|CYCLE|BUS|RX|I2C|XFER|CAN),/.test(line);

export function parseTask(line: string): TaskReport | undefined {
  const match = /^CS_TASK,([^,]{1,32}),(\d),(\d{1,2}),(-?\d),(\d{1,7}),(-?\d{1,5})$/.exec(line.trim());
  if (!match) return undefined;
  const load = Number(match[6]);
  return { name: match[1], state: states[Number(match[2])] ?? "unbekannt", priority: Number(match[3]), core: match[4] === "-1" ? "egal" : match[4],
    stack: Number(match[5]), load: load < 0 ? undefined : load / 10 };
}

export function parseCycle(line: string): CycleReport | undefined {
  const match = /^CS_CYCLE,(\w{1,32}),(\d{1,10}),(\d{1,10}),(\d{1,10})$/.exec(line.trim());
  return match ? { name: match[1], wanted: Number(match[2]), cycle: Number(match[3]), run: Number(match[4]) } : undefined;
}
