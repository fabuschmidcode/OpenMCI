// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Signal recorder: reads values from serial lines, keeps a window of them and waits for a trigger.

export type Point = { t: number; values: Record<string, number> };
export type Trigger = { channel: string; level: number; edge: "rise" | "fall" };
export type Recorder = {
  points: Point[]; channels: string[];
  /** "armed" waits for the trigger, "triggered" records the rest of the window. */
  state: "running" | "armed" | "triggered" | "stopped";
  trigger?: Trigger; triggeredAt?: number;
};

export const maxChannels = 8;
const maxPoints = 20000;

export const newRecorder = (): Recorder => ({ points: [], channels: [], state: "running" });

const numeric = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/**
 * Values in a line: "temp:21.5,feuchte:40" or ">temp:21.5" by name, "1 2 3" or "1,2,3" by position,
 * and the pin reports of OpenMCI. Ordinary text gives nothing.
 */
export function parseValues(line: string): [string, number][] {
  const pin = /^CS_(?:PIN|OUT),(\d{1,2}),[a-zA-Z],(\d+)$/.exec(line.trim());
  if (pin) return [[`GPIO ${pin[1]}`, Number(pin[2])]];
  if (/^CS_/.test(line)) return [];
  const parts = line.trim().replace(/^>/, "").split(/[,;\t]\s*|\s+(?=\S+:|[+-]?[\d.])/).filter(Boolean);
  const found: [string, number][] = [];
  for (const [index, part] of parts.entries()) {
    const split = part.lastIndexOf(":");
    const name = split < 0 ? `Wert ${index + 1}` : part.slice(0, split).trim().slice(0, 30);
    const value = part.slice(split + 1).trim();
    if (!name || !numeric.test(value)) return [];
    found.push([name, Number(value)]);
  }
  return found.slice(0, maxChannels);
}

/** Takes in one line that arrived at time `t` (ms). `span` is the window that is kept. */
export function record(recorder: Recorder, line: string, t: number, span: number): void {
  if (recorder.state === "stopped") return;
  const values = parseValues(line).filter(([name]) => {
    if (recorder.channels.includes(name)) return true;
    if (recorder.channels.length >= maxChannels) return false;
    recorder.channels.push(name);
    return true;
  });
  if (!values.length) return;
  const { points, trigger } = recorder;
  if (recorder.state === "armed" && trigger) {
    const before = points.findLast(point => trigger.channel in point.values)?.values[trigger.channel];
    const now = values.find(([name]) => name === trigger.channel)?.[1];
    if (before !== undefined && now !== undefined && (trigger.edge === "rise" ? before < trigger.level && now >= trigger.level : before > trigger.level && now <= trigger.level)) {
      recorder.state = "triggered";
      recorder.triggeredAt = t;
    }
  }
  points.push({ t, values: Object.fromEntries(values) });
  // After the trigger half a window follows, so the event ends up in the middle.
  if (recorder.state === "triggered" && t - (recorder.triggeredAt ?? t) >= span / 2) recorder.state = "stopped";
  const first = points.findIndex(point => point.t >= t - span);
  const drop = Math.max(first, points.length - maxPoints);
  if (drop > 0) points.splice(0, drop);
}

export function series(recorder: Recorder, channel: string): { t: number; value: number }[] {
  return recorder.points.flatMap(point => channel in point.values ? [{ t: point.t, value: point.values[channel] }] : []);
}

/** Round axis steps around the values. */
export function axis(low: number, high: number, wanted = 4): number[] {
  if (!(high > low)) { low -= 1; high += 1; }
  const raw = (high - low) / wanted;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(factor => factor * power).find(candidate => candidate >= raw) ?? raw;
  const ticks: number[] = [];
  for (let index = Math.floor(low / step); index * step < high + step * .999; index++) ticks.push(Number((index * step).toPrecision(12)));
  return ticks;
}

/** At most about two points per pixel column: the lowest and the highest of each stay visible. */
export function thin(points: { t: number; value: number }[], columns: number): { t: number; value: number }[] {
  if (points.length <= columns * 2) return points;
  const size = Math.ceil(points.length / columns);
  const kept: { t: number; value: number }[] = [];
  for (let start = 0; start < points.length; start += size) {
    const part = points.slice(start, start + size);
    const low = part.reduce((a, b) => b.value < a.value ? b : a);
    const high = part.reduce((a, b) => b.value > a.value ? b : a);
    kept.push(...(low === high ? [low] : low.t <= high.t ? [low, high] : [high, low]));
  }
  return kept;
}

export function csv(recorder: Recorder): string {
  const start = recorder.points[0]?.t ?? 0;
  const cell = (text: string) => /[;"\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  return [["Zeit in ms", ...recorder.channels].map(cell).join(";"),
    ...recorder.points.map(point => [(point.t - start).toFixed(1), ...recorder.channels.map(channel => point.values[channel]?.toString() ?? "")].join(";")), ""].join("\r\n");
}
