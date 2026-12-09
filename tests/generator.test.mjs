// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { checkGenerator, configCode, emptyGenerator, missingFunctions, readGenerator, taskStubs } from "../src/generator.ts";
import { diagCode } from "../src/diag.ts";
import { checkPeers, espNowCode, peerName } from "../src/espnow.ts";
import { applyHooks } from "../src/hooks.ts";
import { applyPinDesign, hasPinDesign } from "../src/pin-code.ts";

const xiao = ["xiao-esp32s3", "esp32:esp32:XIAO_ESP32S3"];
const task = changes => ({ name: "blinken", kind: "cyclic", period: 100, priority: 1, stack: 4096, core: -1, watchdog: false, autostart: true, ...changes });
const i2c = changes => ({ kind: "i2c", name: "sensoren", pins: { sda: 5, scl: 6 }, speed: 100000, ...changes });
const gen = changes => ({ ...emptyGenerator, ...changes });
const errors = (changes, pins = {}, [board, fqbn] = xiao) => checkGenerator(gen(changes), pins, board, fqbn).errors;

test("a valid configuration has no errors", () => {
  assert.deepEqual(errors({ interfaces: [i2c()], tasks: [task()], resources: [{ name: "daten", kind: "queue", length: 4, type: "int" }] }), []);
});

test("pin conflicts stop the generation", () => {
  assert.match(errors({ interfaces: [i2c({ pins: { sda: 5, scl: 5 } })] })[0], /GPIO 5 wird schon/);
  assert.match(errors({ interfaces: [i2c()] }, { 6: { mode: "output", name: "LED" } })[0], /Pinbelegung \(LED\)/);
  assert.match(errors({ interfaces: [i2c({ pins: { sda: 43, scl: 6 } })] })[0], /nicht frei/);
  assert.match(errors({ interfaces: [i2c({ pins: { sda: 5 } })] })[0], /Wähle einen Pin/);
  const devkit = ["esp32-devkit-v1", "esp32:esp32:esp32"];
  assert.match(errors({ interfaces: [i2c({ pins: { sda: 34, scl: 21 } })] }, {}, devkit)[0], /nur ein Eingang/);
});

test("a chip limits how many interfaces and cores there are", () => {
  const c3 = ["esp32c3-supermini", "esp32:esp32:esp32c3"];
  assert.match(errors({ interfaces: [i2c({ pins: { sda: 0, scl: 1 } }), i2c({ name: "zwei", pins: { sda: 3, scl: 4 } })] }, {}, c3)[0], /nur 1 Anschluss\./);
  assert.match(errors({ tasks: [task({ core: 1 })] }, {}, c3)[0], /CPU-Kern/);
});

test("task limits and names are checked", () => {
  for (const changes of [{ period: 0 }, { priority: 25 }, { stack: 100 }, { core: 2 }, { name: "loop" }, { name: "1x" }, { name: "" }, { kind: "event", watchdog: true }, { period: 5000, watchdog: true }]) {
    assert.equal(errors({ tasks: [task(changes)] }).length, 1, JSON.stringify(changes));
  }
  assert.match(errors({ tasks: [task()], resources: [{ name: "blinken", kind: "mutex", length: 1, type: "int" }] })[0], /mehrfach/);
});

test("boards without FreeRTOS only get cyclic functions", () => {
  const uno = ["arduino-uno", "arduino:avr:uno"];
  assert.deepEqual(errors({ tasks: [task()] }, {}, uno), []);
  assert.match(errors({ tasks: [task({ kind: "once" })] }, {}, uno)[0], /Ohne FreeRTOS/);
  const code = configCode(gen({ tasks: [task()] }), uno[1]);
  assert.match(code, /inline void run\(\)/);
  assert.doesNotMatch(code, /xTaskCreate/);
});

test("nothing configured means no file", () => {
  assert.equal(configCode(emptyGenerator, xiao[1]), "");
  assert.equal(espNowCode([]), "");
  assert.deepEqual(readGenerator(undefined), emptyGenerator);
  assert.deepEqual(readGenerator({ tasks: "kaputt" }), emptyGenerator);
});

test("missing task functions are found and can be added once", () => {
  const source = "void blinken() {\n}\nvoid setup() {}\n";
  const tasks = [task(), task({ name: "messen", kind: "event" })];
  assert.deepEqual(missingFunctions(tasks, [source]).map(t => t.name), ["messen"]);
  assert.deepEqual(missingFunctions(tasks, [source + taskStubs([tasks[1]])]), []);
});

test("hooks can be added, replaced and removed without touching user code", () => {
  const source = "// mein Code\r\nvoid setup() {\r\n  Serial.begin(9600);\r\n}\r\nvoid loop() {}\r\n";
  const one = applyHooks(source, [{ file: "core_studio_config.h", call: "core_studio::begin();" }]);
  assert.match(one, /^#include "core_studio_config\.h" .*\r\n\/\/ mein Code/);
  assert.match(one, /void setup\(\) \{\r\n  core_studio::begin\(\); .*\r\n  Serial/);
  assert.equal(applyHooks(one, [{ file: "core_studio_config.h", call: "core_studio::begin();" }]), one);
  assert.equal(applyHooks(one, []), source);
  const both = applyHooks(source, [{ file: "a.h", call: "a();" }, { file: "b.h", call: "b();", loop: true }]);
  assert.equal(applyHooks(both, []), "// mein Code\r\nvoid setup() {\r\n  Serial.begin(9600);\r\n}\r\nvoid loop() {\r\n}\r\n");
  assert.throws(() => applyHooks("int x;", [{ file: "a.h", call: "a();" }]), /setup/);
});

test("hooks and the pin block live side by side", () => {
  const source = "void setup() {\n}\nvoid loop() {}\n";
  const hooks = [{ file: "core_studio_config.h", call: "core_studio::begin();" }];
  const pinned = applyHooks(applyPinDesign(source, "int x;"), hooks);
  assert.equal(applyHooks(applyPinDesign(pinned, "int x;"), hooks), pinned);
  assert.equal(applyPinDesign(applyHooks(pinned, []), ""), source);
});

test("marks from before the app was renamed are still found", () => {
  const source = "void setup() {\n}\nvoid loop() {}\n";
  const hooks = [{ file: "core_studio_config.h", call: "core_studio::begin();" }];
  const now = applyHooks(applyPinDesign(source, "int x;"), hooks);
  const before = now.replaceAll("// OpenMCI: ", "// Core Studio: ");
  assert.notEqual(before, now);
  assert.ok(hasPinDesign(before));
  assert.equal(applyHooks(applyPinDesign(before, "int x;"), hooks), now);
  assert.equal(applyPinDesign(applyHooks(before, []), ""), source);
});

test("the diagnosis lists only pins it can read", () => {
  const code = diagCode({ 2: { mode: "pullup", name: "" }, 4: { mode: "output", name: "" }, 5: { mode: "pwm", name: "" } }, false);
  assert.match(code, /\{2, 'u'/);
  assert.match(code, /\{4, 'D'/);
  assert.doesNotMatch(code, /\{5, /);
  assert.doesNotMatch(code, /core_studio_config/);
});

test("ESP-NOW peers need a MAC and a distinct name", () => {
  assert.equal(peerName("ESP-Now Empfänger 1"), "ESP_NOW_EMPFANGER_1");
  assert.equal(peerName("2. Sensor"), "ESP_2_SENSOR");
  assert.deepEqual(checkPeers([{ name: "A", mac: "84:FC:E6:01:AB:CD" }]), []);
  assert.equal(checkPeers([{ name: "A", mac: "" }]).length, 1);
  assert.equal(checkPeers([{ name: "A b", mac: "84:FC:E6:01:AB:CD" }, { name: "A-b", mac: "84:FC:E6:01:AB:CE" }]).length, 1);
  assert.match(espNowCode([{ name: "A", mac: "84:fc:e6:01:ab:cd" }]), /A\[6\] = \{0x84, 0xFC, 0xE6, 0x01, 0xAB, 0xCD\}/);
});
