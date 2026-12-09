// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Adds every board of the installed Arduino-ESP32 package to src/boards.json.
// Hand-written entries stay as they are; generated ones ("generated": true) are replaced.
// Run again after updating the package:  node scripts/update-boards.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageFolder = join(root, ".toolchain/data/packages/esp32/hardware/esp32");
const version = readdirSync(packageFolder).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const text = readFileSync(join(packageFolder, version, "boards.txt"), "utf8");
const target = join(root, "src/boards.json");

const chips = { esp32: "ESP32", esp32s2: "ESP32-S2", esp32s3: "ESP32-S3", esp32c2: "ESP32-C2", esp32c3: "ESP32-C3", esp32c5: "ESP32-C5",
  esp32c6: "ESP32-C6", esp32c61: "ESP32-C61", esp32h2: "ESP32-H2", esp32p4: "ESP32-P4" };
const names = new Map(), mcus = new Map();
for (const line of text.split(/\r?\n/)) {
  const match = /^([A-Za-z0-9_-]+)\.(name|build\.mcu)=(.+)$/.exec(line);
  if (match) (match[2] === "name" ? names : mcus).set(match[1], match[3].trim());
}

const curated = JSON.parse(readFileSync(target, "utf8")).filter(board => !board.generated);
const knownFqbn = new Set(curated.map(board => board.fqbn));
const knownId = new Set(curated.map(board => board.id));
const generated = [...names].filter(([id]) => !knownFqbn.has(`esp32:esp32:${id}`) && mcus.has(id)).map(([id, name]) => ({
  id: knownId.has(id) ? `esp32-${id}` : id,
  name: name.replace(/_/g, " "),
  fqbn: `esp32:esp32:${id}`,
  profile: false,
  details: `${chips[mcus.get(id)] ?? mcus.get(id)} · Arduino-ESP32 ${version}`,
  generated: true,
})).sort((a, b) => a.name.localeCompare(b.name, "de"));

writeFileSync(target, `${JSON.stringify([...curated, ...generated], null, 2)}\n`);
console.log(`${curated.length} gepflegte und ${generated.length} Boards aus Arduino-ESP32 ${version}`);
