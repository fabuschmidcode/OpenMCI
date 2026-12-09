// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

/** Result of `tool_status` (src-tauri/src/setup.rs). */
export type ToolStatus = {
  source: "starter" | "bundled" | "path";
  cli: string | null;
  cliError: string | null;
  esp32: string | null;
  avr: string | null;
  esptool: boolean;
  linkFixMissing: string[];
  recommendedEsp32: string;
};

export type SetupPackage = "esp32" | "avr";

export type Check = { label: string; ok: boolean; detail: string };

export const sourceLabel: Record<ToolStatus["source"], string> = {
  starter: "lokale Toolchain (Starter)",
  bundled: "mit OpenMCI installiert",
  path: "aus dem Windows-PATH",
};

/** The list on the setup page, in the order the tools are needed. */
export function checks(status: ToolStatus): Check[] {
  const cli = status.cli
    ? { label: "Arduino CLI", ok: true, detail: `${status.cli} · ${sourceLabel[status.source]}` }
    : { label: "Arduino CLI", ok: false, detail: status.cliError ?? "nicht gefunden" };
  return [
    cli,
    { label: "ESP32-Boardpaket", ok: !!status.esp32, detail: status.esp32 ?? `fehlt · empfohlen ${status.recommendedEsp32}` },
    { label: "esptool (MAC lesen, ESP-IDF)", ok: status.esptool, detail: status.esptool ? "vorhanden" : "kommt mit dem ESP32-Paket" },
    { label: "Leerzeichen-Korrektur", ok: !status.linkFixMissing.length,
      detail: status.linkFixMissing.length ? `fehlt für ESP32 ${status.linkFixMissing.join(", ")}` : "in Ordnung" },
    { label: "Arduino-AVR-Paket (Uno, Nano, Mega)", ok: !!status.avr, detail: status.avr ?? "optional" },
  ];
}

/** True when the start page should point to the setup: no CLI, no board package or a missing fix. */
export function setupNeeded(status: ToolStatus | undefined): boolean {
  if (!status) return false;
  return !status.cli || (!status.esp32 && !status.avr) || status.linkFixMissing.length > 0;
}

/** Packages ticked by default: ESP32 unless it is there and fixed, then AVR, nothing once both are there. */
export function defaultPackages(status: ToolStatus): SetupPackage[] {
  if (!status.esp32 || status.linkFixMissing.length) return ["esp32"];
  return status.avr ? [] : ["avr"];
}

/** Why an Arduino build cannot start because of the tools, or undefined. Unknown status blocks nothing. */
export function toolBlocker(status: ToolStatus | undefined, fqbn: string): string | undefined {
  if (!status) return undefined;
  if (!status.cli) return "Arduino CLI fehlt · «Werkzeuge einrichten» auf der Startseite";
  if (fqbn.startsWith("esp32:esp32:") && !status.esp32) return "ESP32-Boardpaket fehlt · «Werkzeuge einrichten»";
  if (fqbn.startsWith("arduino:avr:") && !status.avr) return "Arduino-AVR-Paket fehlt · «Werkzeuge einrichten»";
  return undefined;
}
