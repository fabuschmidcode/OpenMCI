// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Brings the settings of a sketch together with the generated files next to it.
import type { Pins } from "./board-pins.ts";
import { diagCode } from "./diag.ts";
import { checkPeers, espNowCode, type Peer } from "./espnow.ts";
import { checkGenerator, configCode, generatedMark, hasTasks, type Generator } from "./generator.ts";
import type { Hook } from "./hooks.ts";
import { otaCode } from "./ota.ts";
import { checkParts, partsCode } from "./parts.ts";

export type Target = { board: string; fqbn: string; pins: Pins };
export type Generated = {
  /** Contents by file name; an empty content removes the file. */
  files: Record<string, string>; hooks: Hook[]; errors: string[]; warnings: string[];
};

export function peersOf(generator: Generator, devices: { uid: string; name: string; stationMac: string }[]): Peer[] {
  return generator.peers.map(uid => {
    const device = devices.find(entry => entry.uid === uid);
    return { name: device?.name ?? uid, mac: device?.stationMac ?? "" };
  });
}

export function generate(generator: Generator, { board, fqbn, pins }: Target, peers: Peer[]): Generated {
  const { errors, warnings } = checkGenerator(generator, pins, board, fqbn);
  errors.push(...checkPeers(peers));
  const parts = checkParts(generator, generator.parts, pins, board, fqbn);
  errors.push(...parts.errors);
  warnings.push(...parts.warnings);
  if (generator.ota && !hasTasks(fqbn)) errors.push("Das Update über WLAN gibt es nur auf ESP32-Boards.");
  if (generator.ota && generator.peers.length) warnings.push("ESP-NOW und WLAN teilen sich den Funkkanal. Die Gegenstellen müssen auf dem Kanal deines Routers funken.");
  if (errors.length) return { files: {}, hooks: [], errors, warnings };
  const config = configCode(generator, fqbn);
  const cycles = config !== "" && generator.tasks.some(task => task.kind === "cyclic");
  const files = {
    "core_studio_config.h": config,
    "core_studio_diag.h": generator.diagnostics ? diagCode(pins, cycles) : "",
    "core_studio_espnow.h": espNowCode(peers),
    "core_studio_parts.h": partsCode(generator.parts, fqbn, generatedMark),
    "core_studio_ota.h": otaCode(generator.ota, generatedMark),
  };
  const hooks: Hook[] = [];
  if (config) hooks.push(hasTasks(fqbn) ? { file: "core_studio_config.h", call: "core_studio::begin();" } : { file: "core_studio_config.h", call: "core_studio::run();", loop: true });
  if (config && generator.flow.length) hooks.push({ file: "core_studio_config.h", call: "core_studio::begin_flow();", loop: true });
  if (files["core_studio_espnow.h"]) hooks.push({ file: "core_studio_espnow.h", call: "core_studio_espnow::begin();" });
  if (files["core_studio_diag.h"]) hooks.push({ file: "core_studio_diag.h", call: "core_studio_diag::begin();" });
  if (files["core_studio_parts.h"]) hooks.push({ file: "core_studio_parts.h", call: "core_studio_parts::begin();" });
  if (files["core_studio_ota.h"]) hooks.push({ file: "core_studio_ota.h", call: "core_studio_ota::begin();" });
  return { files, hooks, errors, warnings };
}
