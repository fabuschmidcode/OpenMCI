// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Pins } from "./pins";

export type Framework = "arduino" | "esp-idf";
/** `main` is the sketch (or ESP-IDF project folder) the file belongs to. */
export type Sketch = { path: string; main?: string; source: string; framework?: Framework };
export type BuildResult = { success: boolean; stdout: string; stderr: string };
export type NamedLayout = { name: string; board: string; pins: Pins };
export type ToolVersions = { cli: string; core: string };
export type ProjectSettings = {
  version: number; board: string; pins: Pins; xiaoPins: Pins; layouts: NamedLayout[]; activeLayout: string;
  arduinoTools: Record<string, ToolVersions>; device?: string;
  framework?: Framework; idfVersion?: string; idfChip?: string;
  /** Own build profiles; "Debug" and "Release" always exist. "" builds like the board package. */
  profiles?: BuildProfile[]; activeProfile?: string;
  /** Chosen board options, by board id. */
  boardOptions?: Record<string, Record<string, string>>;
  /** Library versions the sketch is bound to, by name. */
  libraries?: Record<string, string>;
  /** Read with `readGenerator`. */
  generator?: unknown;
};
export type BuildProfile = { name: string; optimize: "standard" | "size" | "speed" | "debug"; flags?: string };
export const builtInProfiles = [{ name: "Debug", label: "Debug (Fehlersuche)" }, { name: "Release", label: "Release (klein)" }];
export const optimizeLabels: Record<BuildProfile["optimize"], string> = { standard: "Wie das Boardpaket", size: "Klein (-Os)", speed: "Schnell (-O2)", debug: "Fehlersuche (-Og)" };
export type BoardProfile = { id: string; name: string; fqbn: string };

export const defaultSettings: ProjectSettings = { version: 1, board: "", pins: {}, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {} };

/** The project file keeps the XIAO assignment apart from the one shared by all other boards. */
const xiaoBoard = "xiao-esp32s3";

export function pinsFor(settings: ProjectSettings, board: string): Pins {
  return board === xiaoBoard ? settings.xiaoPins : settings.pins;
}

export function withPins(settings: ProjectSettings, board: string, pins: Pins): ProjectSettings {
  return board === xiaoBoard ? { ...settings, xiaoPins: pins } : { ...settings, pins };
}

/** Arduino platform of a board, e.g. "esp32:esp32" for "esp32:esp32:XIAO_ESP32S3". */
export function coreOf(fqbn: string) {
  return fqbn.split(":").slice(0, 2).join(":");
}

/** Compiler and upload text in the order the output panel shows it. */
export function buildOutput(result: BuildResult) {
  return [result.stdout.trimEnd(), result.stderr.trimEnd()].filter(Boolean).join("\n");
}

export type ProjectGroup = { name: string; targets: { name: string; path: string; board: string | null; device: string | null }[]; versions: string[];
  /** Name of the chosen symbol. */
  icon?: string | null;
  /** Changes whenever the cover picture changes; empty without one. */
  cover?: string | null };

export const sketchFilters = [{ name: "Arduino-Sketch", extensions: ["ino"] }];
