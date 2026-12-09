// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { checks, defaultPackages, setupNeeded, toolBlocker } from "../src/tool-setup.ts";

const ready = { source: "bundled", cli: "1.6.0", cliError: null, esp32: "4.0.0", avr: null, esptool: true, linkFixMissing: [], recommendedEsp32: "4.0.0" };
const fresh = { ...ready, esp32: null, esptool: false };
const noCli = { ...fresh, cli: null, cliError: "Arduino CLI wurde nicht gefunden." };

test("points to the setup only when something essential is missing", () => {
  assert.equal(setupNeeded(undefined), false);
  assert.equal(setupNeeded(ready), false);
  assert.equal(setupNeeded(fresh), true);
  assert.equal(setupNeeded(noCli), true);
  assert.equal(setupNeeded({ ...fresh, avr: "1.8.8" }), false, "AVR allein reicht zum Arbeiten");
  assert.equal(setupNeeded({ ...ready, linkFixMissing: ["4.0.0"] }), true);
});

test("blocks builds whose board package is missing", () => {
  assert.equal(toolBlocker(undefined, "esp32:esp32:XIAO_ESP32S3"), undefined);
  assert.equal(toolBlocker(ready, "esp32:esp32:XIAO_ESP32S3"), undefined);
  assert.match(toolBlocker(fresh, "esp32:esp32:XIAO_ESP32S3"), /ESP32-Boardpaket fehlt/);
  assert.match(toolBlocker(ready, "arduino:avr:uno"), /AVR-Paket fehlt/);
  assert.match(toolBlocker(noCli, "arduino:avr:uno"), /Arduino CLI fehlt/);
});

test("lists the checks with a reason for each missing tool", () => {
  const list = checks(noCli);
  assert.deepEqual(list.map(item => item.ok), [false, false, false, true, false]);
  assert.equal(list[0].detail, "Arduino CLI wurde nicht gefunden.");
  assert.match(checks(fresh)[1].detail, /empfohlen 4\.0\.0/);
  assert.match(checks(ready)[0].detail, /mit OpenMCI installiert/);
});

test("ticks ESP32 first and AVR once ESP32 is there", () => {
  assert.deepEqual(defaultPackages(fresh), ["esp32"]);
  assert.deepEqual(defaultPackages(ready), ["avr"]);
  assert.deepEqual(defaultPackages({ ...ready, avr: "1.8.8" }), []);
  assert.deepEqual(defaultPackages({ ...ready, avr: "1.8.8", linkFixMissing: ["4.0.0"] }), ["esp32"], "die Korrektur läuft mit ESP32");
});
