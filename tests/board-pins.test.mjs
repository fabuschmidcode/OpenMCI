// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { assignable, boardPins, editable, layoutFor, modeAllowed, modeChoices, pinCaution, pinCode, pinLabel, pinSupports } from "../src/board-pins.ts";
import boards from "../src/boards.json" with { type: "json" };

const xiao = layoutFor("xiao-esp32s3");
const devkit = layoutFor("esp32-devkit-v1");

test("every pin layout belongs to a board profile and is consistent", () => {
  for (const [id, layout] of Object.entries(boardPins)) {
    assert.ok(boards.some(board => board.id === id), `${id} fehlt in boards.json`);
    const onHeader = new Set(layout.headers.flat().filter(pin => typeof pin === "number"));
    for (const gpio of layout.editable) {
      assert.ok(onHeader.has(gpio), `${id}: GPIO ${gpio} ist belegbar, aber nicht auf der Leiste`);
      assert.ok(!(gpio in layout.reserved), `${id}: GPIO ${gpio} ist belegbar und reserviert`);
    }
    assert.equal(layout.headers.length, 2);
  }
});

test("existing S3 profiles keep their previous capabilities", () => {
  assert.deepEqual(xiao.editable, [1, 2, 4, 5, 6, 7, 8, 9]);
  assert.ok(pinSupports(xiao, 9, "analog") && pinSupports(xiao, 14, "touch"));
  assert.ok(!pinSupports(xiao, 21, "analog") && !pinSupports(xiao, 46, "pwm"));
  assert.ok(pinSupports(xiao, "VUSB", "5V"));
  assert.equal(pinLabel(xiao, 1), "D0 · GPIO 1");
  const waveshare = layoutFor("waveshare-n8r8");
  assert.ok(editable(waveshare, 21) && !modeAllowed(waveshare, 21, "analog"));
});

test("ESP32 input-only pins offer no outputs or pull-ups", () => {
  const choices = modeChoices(devkit, 34);
  assert.deepEqual(choices.output, []);
  assert.deepEqual(choices.input.map(([mode]) => mode), ["input", "analog"]);
  assert.ok(!modeAllowed(devkit, 34, "pullup"));
  assert.deepEqual(modeChoices(devkit, 25).output.map(([mode]) => mode), ["output", "pwm", "dac"]);
  assert.ok(modeAllowed(devkit, 4, "touch"));
  assert.ok(!modeAllowed(layoutFor("esp32c3-supermini"), 4, "touch"));
});

test("generated code keeps the existing format and adds DAC and touch", () => {
  const s3 = pinCode({ 4: { mode: "output", name: "LED" } }, "xiao-esp32s3");
  assert.equal(s3.error, undefined);
  assert.match(s3.text, /constexpr int CS_PIN_LED = 4;\n\ninline void configurePins\(\) \{\n  pinMode\(CS_PIN_LED, OUTPUT\);/);
  const esp32 = pinCode({ 25: { mode: "dac", name: "Motor" }, 4: { mode: "touch", name: "Taste" } }, "esp32-devkit-v1");
  assert.match(esp32.text, /dacWrite\(CS_PIN_MOTOR, 0\);/);
  assert.match(esp32.text, /touchRead\(CS_PIN_TASTE\)/);
});

test("rejects modes the pin does not support", () => {
  assert.match(pinCode({ 34: { mode: "output", name: "" } }, "esp32-devkit-v1").error, /nicht freigegeben/);
  assert.match(pinCode({ 19: { mode: "input", name: "" } }, "xiao-esp32s3").error, /nicht freigegeben/);
  assert.match(pinCode({ 4: { mode: "input", name: "" } }, "esp32").error, /keine Pinbelegung/);
});

test("warns about ADC2 with radio and about strapping pins", () => {
  const code = pinCode({ 26: { mode: "analog", name: "Poti" }, 12: { mode: "input", name: "Schalter" } }, "esp32-devkit-v1");
  assert.ok(code.warnings.some(text => text.includes("ADC2") && text.includes("ESP-NOW")));
  assert.ok(code.warnings.some(text => text.startsWith("GPIO 12")));
  assert.deepEqual(pinCode({ 32: { mode: "analog", name: "Poti" } }, "esp32-devkit-v1").warnings, []);
});

test("safe pins leave out strapping and UART pins, which stay usable on request", () => {
  assert.deepEqual(xiao.headers.flat().filter(pin => typeof pin === "number" && assignable(xiao, pin, true)), [1, 2, 4, 5, 6, 9, 8, 7]);
  assert.match(pinCaution(xiao, 3), /Strapping/);
  assert.match(pinCaution(xiao, 43), /Serielle/);
  assert.ok(assignable(xiao, 3, false) && assignable(xiao, 44, false));
  assert.equal(pinCaution(xiao, 4), undefined);
  // Strapping pins of the first ESP32 are free pins with a note: not safe, but usable.
  assert.ok(!assignable(devkit, 12, true) && assignable(devkit, 12, false));
  assert.ok(assignable(devkit, 34, true), "input-only is a limit, not a risk");
  const waveshare = layoutFor("waveshare-n8r8");
  assert.match(pinCaution(waveshare, 46), /LOW/);
  for (const blocked of [19, 20, 35, 36, 37]) assert.ok(!assignable(waveshare, blocked, false), `GPIO ${blocked}`);
  const code = pinCode({ 3: { mode: "input", name: "Taste" } }, "xiao-esp32s3");
  assert.equal(code.error, undefined);
  assert.ok(code.warnings.some(text => text.startsWith("GPIO 3 (TASTE)")));
});
