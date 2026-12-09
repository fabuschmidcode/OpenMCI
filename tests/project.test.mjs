// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { buildOutput, coreOf, defaultSettings, pinsFor, withPins } from "../src/project.ts";

const led = { 2: { mode: "output", name: "led" } };

test("the XIAO keeps its own pin assignment, all other boards share one", () => {
  const xiao = withPins(defaultSettings, "xiao-esp32s3", led);
  assert.deepEqual(xiao.xiaoPins, led);
  assert.deepEqual(xiao.pins, {});
  assert.deepEqual(pinsFor(xiao, "xiao-esp32s3"), led);
  assert.deepEqual(pinsFor(xiao, "esp32-devkit-v1"), {});

  const other = withPins(xiao, "esp32-devkit-v1", { 4: { mode: "input", name: "taster" } });
  assert.deepEqual(pinsFor(other, "xiao-esp32s3"), led);
  assert.deepEqual(Object.keys(pinsFor(other, "esp32-devkit-v1")), ["4"]);
  assert.deepEqual(defaultSettings.pins, {});
});

test("the platform is the first two parts of the FQBN", () => {
  assert.equal(coreOf("esp32:esp32:XIAO_ESP32S3"), "esp32:esp32");
  assert.equal(coreOf("arduino:avr:uno"), "arduino:avr");
  assert.equal(coreOf(""), "");
});

test("build output joins stdout and stderr without empty parts", () => {
  assert.equal(buildOutput({ success: true, stdout: "fertig\n", stderr: "" }), "fertig");
  assert.equal(buildOutput({ success: false, stdout: "a\n\n", stderr: "fehler\n" }), "a\nfehler");
  assert.equal(buildOutput({ success: true, stdout: "", stderr: "" }), "");
});
