// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Puts the Arduino CLI into .toolchain/cli, where the Tauri build expects it.
// Run:  npm run setup    or, with a zip you already have:  node scripts/fetch-arduino-cli.mjs <zip>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const version = "1.6.0";
const sha256 = "2769b9b282ce597db9679d8ec14d726d57004ca4205ef4d7a795bf36b6cdc9d8";
const url = `https://github.com/arduino/arduino-cli/releases/download/v${version}/arduino-cli_${version}_Windows_64bit.zip`;
const target = join(dirname(fileURLToPath(import.meta.url)), "../.toolchain/cli");

if (process.platform !== "win32") throw new Error("OpenMCI läuft bisher nur unter Windows.");
if (["arduino-cli.exe", "LICENSE.txt"].every(file => existsSync(join(target, file)))) {
  console.log("Arduino CLI ist schon vorhanden.");
  process.exit();
}

let data;
if (process.argv[2]) data = readFileSync(process.argv[2]);
else {
  console.log(`Lade ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download fehlgeschlagen: HTTP ${response.status}`);
  data = Buffer.from(await response.arrayBuffer());
}
const actual = createHash("sha256").update(data).digest("hex");
if (actual !== sha256) throw new Error(`Falsche Prüfsumme: ${actual}`);

const temp = mkdtempSync(join(tmpdir(), "core-studio-"));
try {
  const zip = join(temp, "arduino-cli.zip");
  writeFileSync(zip, data);
  mkdirSync(target, { recursive: true });
  // The tar of Windows reads zip files; the one of Git Bash does not.
  execFileSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", zip, "-C", target]);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`Arduino CLI ${version} liegt in .toolchain/cli.`);
