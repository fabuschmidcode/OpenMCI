// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Open files of the editor. Pure logic, so it can be tested without React or Tauri.
import type { ProjectSettings, Sketch } from "./project";

/** One open file with its unsaved work. Files of the same sketch share the settings on disk. */
export type Doc = { sketch: Sketch; source: string; settings: ProjectSettings; originalSettings: ProjectSettings };

export const textDirty = (doc: Doc) => doc.sketch.source !== doc.source;
export const settingsDirty = (doc: Doc) => JSON.stringify(doc.settings) !== JSON.stringify(doc.originalSettings);
export const isDirty = (doc: Doc) => textDirty(doc) || settingsDirty(doc);

/** The sketch a file belongs to; a main sketch belongs to itself. */
export const mainOf = (sketch: Sketch) => sketch.main ?? sketch.path;

/**
 * What to show for a file just read from disk. Unsaved text of an earlier visit wins, together
 * with the disk text it started from, so a change from outside is still noticed when saving.
 */
export function resume(kept: Doc | undefined, read: Sketch, onDisk: ProjectSettings): Doc {
  const fresh: Doc = { sketch: read, source: read.source, settings: onDisk, originalSettings: onDisk };
  if (!kept || !isDirty(kept)) return fresh;
  return {
    ...(textDirty(kept) ? { sketch: kept.sketch, source: kept.source } : { sketch: fresh.sketch, source: fresh.source }),
    ...(settingsDirty(kept) ? { settings: kept.settings, originalSettings: kept.originalSettings } : { settings: onDisk, originalSettings: onDisk }),
  };
}

export const addTab = (order: string[], path: string) => order.includes(path) ? order : [...order, path];

/** Tab to show after `closed` are gone: the active one if it stays, else its nearest neighbour. */
export function afterClosing(order: string[], active: string | undefined, closed: string[]): string | undefined {
  if (active === undefined || !closed.includes(active)) return active;
  const at = order.indexOf(active);
  const stays = (path: string) => !closed.includes(path);
  return order.slice(at).find(stays) ?? order.slice(0, Math.max(at, 0)).reverse().find(stays);
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
