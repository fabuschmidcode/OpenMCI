// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Extensions add templates and boards. They are plain data; nothing in them is ever executed.
import { boardPins, type BoardPins } from "./board-pins.ts";
import type { BoardProfile } from "./project.ts";

export type Template = { name: string; description?: string; source: string; generator?: unknown };
export type ExtensionBoard = { id: string; name: string; details?: string; fqbn: string; pins: BoardPins };
export type Permission = "templates" | "boards";
export type Extension = { apiVersion: number; name: string; version?: string; description?: string; permissions: Permission[]; templates: Template[]; boards: ExtensionBoard[] };
export type LoadedExtension = { file: string; extension: Extension | null; error: string | null };

export const permissionLabels: Record<Permission, string> = { templates: "Vorlagen hinzufügen", boards: "Boards hinzufügen" };
/** Templates and boards made in OpenMCI itself. */
export const ownName = "Eigene";
export const boardPrefix = "eigen-";

export function ownExtension(loaded: LoadedExtension[]): Extension {
  return loaded.find(entry => entry.extension?.name === ownName)?.extension
    ?? { apiVersion: 1, name: ownName, description: "Deine eigenen Vorlagen und Boards", permissions: ["templates", "boards"], templates: [], boards: [] };
}

/** Pin data from a file may lack anything; only complete data may reach the drawing. */
function validPins(pins: BoardPins | undefined): pins is BoardPins {
  const isList = (list: unknown) => Array.isArray(list) && list.every(Number.isInteger);
  const isTexts = (texts: unknown) => !!texts && typeof texts === "object" && Object.values(texts).every(text => typeof text === "string");
  return !!pins && typeof pins.chip === "string" && typeof pins.label === "string"
    && Array.isArray(pins.headers) && pins.headers.length === 2 && pins.headers.every(side => Array.isArray(side) && side.every(pin => typeof pin === "string" || Number.isInteger(pin)))
    && [pins.editable, pins.adc1, pins.adc2, pins.touch, pins.dac, pins.inputOnly, pins.noDigital, pins.noPwm, pins.usb, pins.uart].every(isList)
    && [pins.printed, pins.reserved, pins.notes].every(isTexts) && typeof pins.usbOptions === "string";
}

/** Puts the boards of all extensions into the lists the whole app reads. */
export function registerBoards(loaded: LoadedExtension[], boards: (BoardProfile & { details?: string })[]): void {
  for (let index = boards.length - 1; index >= 0; index--) if (boards[index].id.startsWith(boardPrefix)) boards.splice(index, 1);
  for (const id of Object.keys(boardPins)) if (id.startsWith(boardPrefix)) delete boardPins[id];
  for (const { extension } of loaded) for (const board of extension?.boards ?? []) {
    if (boards.some(entry => entry.id === board.id) || !validPins(board.pins)) continue;
    boards.push({ id: board.id, name: board.name, fqbn: board.fqbn, details: board.details ?? extension?.name });
    boardPins[board.id] = board.pins;
  }
}

/** Board with known pin abilities for a chip; own boards take the abilities from there. */
const references: Record<string, string> = { "ESP32": "esp32-devkit-v1", "ESP32-S3": "waveshare-n8r8", "ESP32-C3": "esp32c3-supermini", "ESP32-C6": "esp32c6-devkitc1" };
export const chipNames = Object.keys(references);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
/** Pins wired to the flash chip inside the module. */
const flashPins: Record<string, number[]> = { "ESP32": range(6, 11), "ESP32-S3": range(26, 32), "ESP32-C3": range(11, 17), "ESP32-C6": range(24, 30) };
const lastPin: Record<string, number> = { "ESP32": 39, "ESP32-S3": 48, "ESP32-C3": 21, "ESP32-C6": 30 };
const missingPins: Record<string, number[]> = { "ESP32": [20, 24, ...range(28, 31)], "ESP32-S3": range(22, 25), "ESP32-C3": [], "ESP32-C6": [] };
const supply = new Set(["3V3", "5V", "GND", "VIN", "VUSB", "VBUS", "BAT", "EN", "RST", "NC"]);

export type BoardDraft = { name: string; chip: string; fqbn: string; left: string; right: string; picture?: string };

/** Reads one side of the board: "D0 = 1", "1" or "GND" per line, from top to bottom. */
function readSide(text: string, chip: string, printed: Record<string, string>, problems: string[]): (number | string)[] {
  return text.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
    const match = /^(?:(.+?)\s*=\s*)?(?:GPIO\s*|IO\s*)?(\d{1,2})$/i.exec(line);
    if (!match) {
      const label = line.toUpperCase();
      if (!supply.has(label)) problems.push(`«${line}» verstehe ich nicht. Schreibe «D0 = 1», «1» oder zum Beispiel «GND».`);
      return label;
    }
    const gpio = Number(match[2]);
    if (gpio > lastPin[chip] || missingPins[chip].includes(gpio)) problems.push(`GPIO ${gpio} gibt es auf dem ${chip} nicht.`);
    if (match[1]) printed[gpio] = match[1].trim().slice(0, 12);
    return gpio;
  });
}

export function draftBoard(draft: BoardDraft): { board?: ExtensionBoard; problems: string[] } {
  const problems: string[] = [];
  const name = draft.name.trim();
  const slug = name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  if (!slug) problems.push("Gib dem Board einen Namen.");
  if (!draft.fqbn.startsWith("esp32:")) problems.push("Wähle ein ESP32-Board, für das kompiliert wird.");
  const reference = boardPins[references[draft.chip]];
  if (!reference) return { problems: [...problems, "Wähle einen Chip."] };
  const printed: Record<string, string> = {};
  const headers = [readSide(draft.left, draft.chip, printed, problems), readSide(draft.right, draft.chip, printed, problems)];
  const pins = headers.flat().filter(pin => typeof pin === "number");
  if (!pins.length) problems.push("Trage mindestens einen GPIO ein.");
  const twice = pins.find((pin, index) => pins.indexOf(pin) !== index);
  if (twice !== undefined) problems.push(`GPIO ${twice} kommt zweimal vor.`);
  if (problems.length) return { problems };
  const reserved: Record<string, string> = {};
  for (const pin of pins) {
    if (flashPins[draft.chip].includes(pin)) reserved[pin] = "Mit dem Flash-Speicher verbunden";
    else if (reference.usb.includes(pin)) reserved[pin] = "USB";
    else if (reference.uart.includes(pin)) reserved[pin] = "Serielle Schnittstelle (USB-Wandler)";
  }
  const generic = /^esp32:esp32:esp32(s3|c3|c6)?$/.test(draft.fqbn.split(":").slice(0, 3).join(":"));
  return { problems, board: { id: `${boardPrefix}${slug}`, name, details: `Eigenes Board · ${draft.chip}`, fqbn: draft.fqbn, pins: {
    ...structuredClone(reference), label: name, style: pins.length > 24 ? "devkit" : "compact", checked: false, headers, printed, reserved,
    editable: pins.filter(pin => !(pin in reserved)).sort((a, b) => a - b), usbOptions: generic ? reference.usbOptions : "",
    ...draft.picture ? { picture: draft.picture } : {},
  } } };
}
