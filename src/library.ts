// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

/** Helpers for the project library: names and the history of a project. */

export type Change = { sketch: string; state: "new" | "changed" | "removed" | "same"; added: number; removed: number };
export type VersionInfo = { name: string; note: string; created: number; changes: Change[] };
/** Versions newest first; `working` compares the saved files with the newest version. */
export type History = { versions: VersionInfo[]; working: Change[] };

const umlauts: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss" };

/** Folder and file name of a sketch. The Arduino tools only accept letters, digits and underscores. */
export function sketchFolderName(input: string) {
  return input.trim()
    .replace(/[äöüÄÖÜß]/g, letter => umlauts[letter])
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^A-Za-z0-9_]/g, "")
    .slice(0, 64);
}

/** Why a project or folder cannot get this name, if anything. `existing` are the names next to it. Windows treats upper and lower case as the same folder. */
export function projectNameError(name: string, existing: string[]) {
  const value = name.trim();
  if (!value) return "Gib dem Projekt einen Namen.";
  if ([...value].length > 64) return "Der Name darf höchstens 64 Zeichen lang sein.";
  if (!/^[\p{L}\p{N} _-]+$/u.test(value)) return "Erlaubt sind Buchstaben, Zahlen, Leerzeichen, Bindestriche und Unterstriche.";
  if (/^(sketches|versionen)$/i.test(value)) return `«${value}» ist als Name reserviert.`;
  if (existing.some(entry => entry.toLowerCase() === value.toLowerCase())) return "Diesen Namen gibt es hier schon.";
  return undefined;
}

// Projects and folders are named by their path inside the library, e.g. "ESP-Projekte/Funk/ESP Now".

/** Last part of a library path: the name of the project or folder itself. */
export const leafName = (item: string) => item.split("/").at(-1) ?? item;
/** Folder a project or folder sits in; "" is the library itself. */
export const parentFolder = (item: string) => item.split("/").slice(0, -1).join("/");
export const joinPath = (folder: string, name: string) => folder ? `${folder}/${name}` : name;
/** A library path for reading: "ESP-Projekte › Funk › ESP Now". */
export const showPath = (item: string) => item.split("/").join(" › ");
/** True if `item` is `folder` or lies somewhere inside it. */
export const isInside = (item: string, folder: string) => item === folder || item.startsWith(`${folder}/`);
/** True if `item` may be moved into `folder`: not where it already is, not into itself. */
export const canMoveTo = (item: string, folder: string) => folder !== parentFolder(item) && !isInside(folder, item);
/** Names of the entries directly inside a folder. */
export const namesIn = (folder: string, items: string[]) => items.filter(item => parentFolder(item) === folder).map(leafName);
/** Version names with the newest number first: V10, V9, … */
export const sortVersions = (versions: string[]) => [...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

/** Next free name in the row V1, V2, V3 … */
export function nextVersionName(existing: string[]) {
  const highest = Math.max(0, ...existing.map(name => /^V(\d+)$/i.exec(name)).map(match => match ? Number(match[1]) : 0));
  return `V${highest + 1}`;
}

/** True if a version was made by OpenMCI before going back to an older one. */
export function isAutomatic(version: string) {
  return version.startsWith("auto_");
}

/** Name for the automatic backup before a restore, e.g. auto_20261203_174501. */
export function backupName(date = new Date()) {
  const two = (value: number) => String(value).padStart(2, "0");
  return `auto_${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}
