// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Settings and texts of the serial monitor.

export type SerialLine = { id: number; at: number; text: string };

/** The same choice as in the Arduino IDE. */
export const lineEnds = { none: "", nl: "\n", cr: "\r", crlf: "\r\n" };
export type LineEnd = keyof typeof lineEnds;
export const lineEndNames: Record<LineEnd, string> = { none: "Kein Zeilenende", nl: "Neue Zeile (NL)", cr: "Wagenrücklauf (CR)", crlf: "NL und CR" };

export const baudRates = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000];

export type SerialPrefs = { follow: boolean; times: boolean; end: LineEnd };

export function readPrefs(stored: string | null): SerialPrefs {
  let saved: Partial<SerialPrefs> = {};
  try { saved = JSON.parse(stored ?? "{}") ?? {}; } catch { /* starts with the defaults */ }
  return { follow: saved.follow !== false, times: saved.times === true, end: saved.end && Object.hasOwn(lineEnds, saved.end) ? saved.end : "nl" };
}

/** Local time of day with milliseconds, "14:03:07.045". */
export function clock(at: number) {
  const time = new Date(at);
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  return `${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}.${pad(time.getMilliseconds(), 3)}`;
}

/** Sent texts, oldest first and without repeating the last one. */
export const remember = (history: string[], text: string) =>
  !text || history.at(-1) === text ? history : [...history.slice(-49), text];
