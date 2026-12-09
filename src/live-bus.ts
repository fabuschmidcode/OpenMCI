// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Interfaces (UART, I2C, SPI, CAN) of the live test: which pins they may use and what the test program reports.
import type { BoardPins } from "./board-pins.ts";
import { chipOf, driven, interfaceInfo, type InterfaceKind } from "./generator.ts";

export type Bus = { kind: InterfaceKind; pins: Record<string, number>; speed: number };
/** One signal of one interface, e.g. RX of the first one. */
export type Signal = { bus: number; name: string };

export const busKinds = ["uart", "i2c", "spi", "twai"] as const satisfies readonly InterfaceKind[];
export const busNames: Record<InterfaceKind, string> = { uart: "UART", i2c: "I2C", spi: "SPI", twai: "CAN" };

/** "UART 2" for the second UART in the list. */
export function busLabel(buses: Bus[], index: number) {
  const { kind } = buses[index];
  return `${busNames[kind]} ${buses.slice(0, index + 1).filter(bus => bus.kind === kind).length}`;
}

export const signalsOf = (kind: InterfaceKind) => interfaceInfo[kind].pins;

/** Listening works without TX; everything else needs all its signals. */
export const isOptional = (kind: InterfaceKind, name: string) => kind === "uart" && name === "tx";

export function canAdd(buses: Bus[], kind: InterfaceKind, layout: BoardPins) {
  return buses.filter(bus => bus.kind === kind).length < chipOf(layout).limits[kind];
}

export const newBus = (kind: InterfaceKind): Bus => ({ kind, pins: {}, speed: interfaceInfo[kind].speed });

/**
 * Whether a pin can carry a signal. The board's own RX/TX carry the test program itself,
 * unless the board is connected through its native USB port.
 */
export function signalAllowed(layout: BoardPins, name: string, gpio: number, nativeUsb: boolean) {
  const free = layout.uart.includes(gpio) ? nativeUsb : layout.editable.includes(gpio);
  return free && !(layout.inputOnly.includes(gpio) && driven.has(name));
}

/** The signal on a pin, if any. */
export function signalAt(buses: Bus[], gpio: number): Signal | undefined {
  for (const [bus, { pins }] of buses.entries()) {
    const name = Object.keys(pins).find(signal => pins[signal] === gpio);
    if (name) return { bus, name };
  }
  return undefined;
}

export function releasePin(buses: Bus[], gpio: number): Bus[] {
  return buses.map(bus => ({ ...bus, pins: Object.fromEntries(Object.entries(bus.pins).filter(([, pin]) => pin !== gpio)) }));
}

/** Puts a signal on a pin; whatever was there before loses it. */
export function assignSignal(buses: Bus[], { bus, name }: Signal, gpio: number): Bus[] {
  return releasePin(buses, gpio).map((entry, index) => index === bus ? { ...entry, pins: { ...entry.pins, [name]: gpio } } : entry);
}

/** What keeps an interface from being tested, in words for the user. */
export function busProblem(buses: Bus[], index: number, layout: BoardPins, nativeUsb: boolean): string | undefined {
  const { kind, pins } = buses[index];
  const missing = signalsOf(kind).filter(name => pins[name] === undefined && !isOptional(kind, name));
  if (missing.length) return `Zieh ${missing.map(name => name.toUpperCase()).join(", ")} auf einen Pin.`;
  const wrong = Object.entries(pins).find(([name, gpio]) => !signalAllowed(layout, name, gpio, nativeUsb));
  if (wrong) return `GPIO ${wrong[1]} geht nicht für ${wrong[0].toUpperCase()}. Zieh das Signal auf einen anderen Pin.`;
  return undefined;
}

/** How the test program names an interface, so old data never shows up under a changed one. */
export function busKey({ kind, pins, speed }: Bus) {
  return `${kind},${signalsOf(kind).map(name => pins[name] ?? -1).join(".")},${speed}`;
}

export function readBuses(text: string | null, layout: BoardPins): Bus[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(saved)) return [];
    let buses: Bus[] = [];
    for (const entry of saved as Partial<Bus>[]) {
      if (!entry || !busKinds.includes(entry.kind!) || !canAdd(buses, entry.kind!, layout)) continue;
      const kind = entry.kind!;
      buses = [...buses, { ...newBus(kind), ...interfaceInfo[kind].speeds.includes(entry.speed!) ? { speed: entry.speed! } : {} }];
      for (const name of signalsOf(kind)) {
        const gpio = entry.pins?.[name];
        if (Number.isInteger(gpio) && signalAllowed(layout, name, gpio!, true)) buses = assignSignal(buses, { bus: buses.length - 1, name }, gpio!);
      }
    }
    return buses;
  } catch {
    return [];
  }
}

// What the test program reports

export type BusReport = { bus: number } & (
  | { type: "state"; key: string; state: string }
  | { type: "data"; bytes: number[] }
  /** Without addresses the bus itself does not work. */
  | { type: "found"; addresses?: number[] }
  | { type: "reply"; address: number; error: number; bytes: number[] }
  | { type: "frame"; id: string; bytes: number[] });

/** "3C 0x68,7f" as bytes, or nothing if it is not hex. */
export function parseHex(text: string): number[] | undefined {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean).map(part => part.replace(/^0x/i, ""))
    .flatMap(part => part.length > 2 && part.length % 2 === 0 ? part.match(/../g)! : [part]);
  return parts.every(part => /^[0-9a-f]{1,2}$/i.test(part)) ? parts.map(part => parseInt(part, 16)) : undefined;
}

export const hex = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");

export function parseBusLine(line: string): BusReport | undefined {
  const match = /^CS_(BUS|RX|I2C|XFER|CAN),(\d),(.*)$/.exec(line);
  if (!match) return undefined;
  const bus = Number(match[2]);
  const rest = match[3];
  switch (match[1]) {
    case "BUS": {
      const state = /^((?:uart|i2c|spi|twai),[-\d.]+,\d+),(\w+)$/.exec(rest);
      return state ? { type: "state", bus, key: state[1], state: state[2] } : undefined;
    }
    case "RX": return { type: "data", bus, bytes: (rest.match(/%[0-9A-F]{2}|[^%]/g) ?? []).map(part => part.length === 3 ? parseInt(part.slice(1), 16) : part.charCodeAt(0)) };
    case "I2C": {
      if (rest === "!") return { type: "found", bus };
      const addresses = parseHex(rest.replaceAll(".", " "));
      return addresses && { type: "found", bus, addresses };
    }
    case "XFER": {
      const reply = /^(\d{1,3}),(\d),((?:[0-9A-F]{2})*)$/.exec(rest);
      return reply ? { type: "reply", bus, address: Number(reply[1]), error: Number(reply[2]), bytes: parseHex(reply[3].replace(/../g, "$& "))! } : undefined;
    }
    default: {
      const frame = /^([0-9A-F]{1,8}x?),((?:[0-9A-F]{2})*)$/.exec(rest);
      return frame ? { type: "frame", bus, id: frame[1], bytes: parseHex(frame[2].replace(/../g, "$& "))! } : undefined;
    }
  }
}

export type BusData = {
  /** From `busKey`; empty until the test program reports it. */
  key: string; state: string; seen: number;
  bytes: number[];
  /** null: the bus does not work; undefined: no search has ended yet. */
  found?: number[] | null;
  reply?: { address: number; error: number; bytes: number[]; seen: number };
  frames: { id: string; bytes: number[]; seen: number; count: number }[];
};

const keptBytes = 4096;
const keptFrames = 50;

/** Adds a report to what is known about an interface. */
export function applyReport(buses: Record<number, BusData>, report: BusReport, seen: number): Record<number, BusData> {
  const fresh: BusData = { key: "", state: "", seen: 0, bytes: [], frames: [] };
  let data = buses[report.bus] ?? fresh;
  switch (report.type) {
    case "state":
      // Another interface took over this number: its data starts anew.
      if (data.key && data.key !== report.key) data = fresh;
      data = { ...data, key: report.key, state: report.state, seen };
      break;
    case "data": data = { ...data, bytes: [...data.bytes, ...report.bytes].slice(-keptBytes) }; break;
    case "found": data = { ...data, found: report.addresses ?? null }; break;
    case "reply": data = { ...data, reply: { address: report.address, error: report.error, bytes: report.bytes, seen } }; break;
    case "frame": {
      // One row per identifier, as a busy bus repeats the same ones all the time.
      const known = data.frames.find(frame => frame.id === report.id);
      const row = { id: report.id, bytes: report.bytes, seen, count: (known?.count ?? 0) + 1 };
      data = { ...data, frames: known ? data.frames.map(frame => frame === known ? row : frame) : [...data.frames, row].slice(-keptFrames) };
    }
  }
  return { ...buses, [report.bus]: data };
}

/** Readable text of received bytes; control characters other than line breaks become dots. */
export function bytesText(bytes: number[]) {
  return new TextDecoder().decode(Uint8Array.from(bytes)).replace(/\r\n?/g, "\n").replace(/[^\P{C}\n\t]/gu, "·");
}

export const bytesHex = (bytes: number[]) => bytes.map(hex).join(" ");
