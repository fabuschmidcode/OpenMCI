// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

/** Chips that ESP-IDF can build for; same list as `CHIPS` in src-tauri/src/idf.rs. */
export const idfChips = ["esp32", "esp32s2", "esp32s3", "esp32c2", "esp32c3", "esp32c5", "esp32c6", "esp32h2", "esp32p4"] as const;

export type IdfInstall = { path: string; version: string };

/** Installation a build would use: newest without wish, else "5.3" matches 5.3.x. Installs come newest first. */
export function chosenInstall(wanted: string | undefined, installs: IdfInstall[]): IdfInstall | undefined {
  const wish = (wanted ?? "").trim();
  return installs.find(install => !wish || install.version === wish || install.version.startsWith(`${wish}.`));
}

/** Why an ESP-IDF project cannot be built yet, or undefined if it can. `installs` undefined = still loading. */
export function idfBuildBlocker(chip: string | undefined, wanted: string | undefined, installs: IdfInstall[] | undefined): string | undefined {
  if (!chip) return "Wähle zuerst den ESP-IDF-Chip";
  if (!installs) return "ESP-IDF-Installationen werden gesucht";
  if (!installs.length) return "ESP-IDF ist nicht installiert";
  if (!chosenInstall(wanted, installs)) return `ESP-IDF ${wanted?.trim()} ist nicht installiert`;
  return undefined;
}
