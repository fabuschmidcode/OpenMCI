// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { emptyGenerator, readGenerator } from "../src/generator.ts";
import { generate } from "../src/generated.ts";
import { otaCode, validAddress } from "../src/ota.ts";
import { checkParts, newPart, partLibraries, partsCode, partTypes, pinFits, readParts } from "../src/parts.ts";

const xiao = ["xiao-esp32s3", "esp32:esp32:XIAO_ESP32S3"];
const part = (type, name, pins, options) => ({ ...newPart(type, name), pins, ...options && { options } });

test("jedes Bauteil des Katalogs ergibt vollständigen Code", () => {
  for (const [id, type] of Object.entries(partTypes)) {
    const pins = Object.fromEntries(type.signals.map((signal, index) => [signal.key, [1, 2, 4, 5][index]]));
    const code = partsCode([part(id, "teil", pins)], xiao[1], "// Marke");
    assert.match(code, /^\/\/ Marke\n#pragma once/, id);
    assert.doesNotMatch(code, /undefined|NaN\b/, id);
    assert.match(code, new RegExp(`inline ${type.struct} teil`), id);
    assert.equal((code.match(/{/g) ?? []).length, (code.match(/}/g) ?? []).length, id);
    assert.ok(type.example("teil").every(line => line.includes("teil") || /^delay/.test(line)), id);
  }
});

test("prüft Pins, Namen und Werte", () => {
  const check = (parts, pins = {}, generator = emptyGenerator) => checkParts(generator, parts, pins, ...xiao).errors;
  assert.deepEqual(check([part("led", "lampe", { pin: 1 })]), []);
  assert.match(check([part("led", "lampe", {})])[0], /Wähle einen Pin/);
  assert.match(check([part("led", "lampe", { pin: 20 })])[0], /geht dafür/);
  assert.match(check([part("led", "lampe", { pin: 1 })], { 1: { mode: "output", name: "" } })[0], /schon belegt/);
  assert.match(check([part("led", "a", { pin: 1 }), part("button", "b", { pin: 1 })])[0], /schon belegt/);
  assert.match(check([part("ultrasonic", "a", { trigger: 1, echo: 1 })])[0], /schon belegt/);
  assert.match(check([part("led", "a", { pin: 1 }), part("led", "a", { pin: 2 })])[0], /gibt es schon/);
  assert.match(check([part("led", "Led", { pin: 1 })])[0], /gibt es schon/);
  assert.match(check([part("led", "1x", { pin: 1 })])[0], /als Namen/);
  assert.match(check([part("pixels", "a", { pin: 1 }, { count: 0 })])[0], /1 bis 1000/);
});

test("I2C-Bauteile teilen sich ihre Leitungen, aber nur dieselben", () => {
  const bus = { sda: 5, scl: 6 };
  const generator = { ...emptyGenerator, interfaces: [{ kind: "i2c", name: "bus", pins: bus, speed: 100000 }] };
  assert.deepEqual(checkParts(generator, [part("bme280", "wetter", bus), part("oled", "anzeige", bus)], {}, ...xiao).errors, []);
  assert.match(checkParts(emptyGenerator, [part("bme280", "wetter", bus), part("oled", "anzeige", { sda: 1, scl: 2 })], {}, ...xiao).errors[0], /dieselben Pins/);
  assert.match(checkParts(generator, [part("led", "lampe", { pin: 5 })], {}, ...xiao).errors[0], /schon belegt/);
  const code = partsCode([part("bme280", "wetter", bus), part("oled", "anzeige", bus)], xiao[1], "//");
  assert.equal(code.match(/Wire\.begin\(5, 6\)/g).length, 1);
  assert.match(partsCode([part("oled", "anzeige", bus)], "arduino:avr:uno", "//"), /Wire\.begin\(\);/);
});

test("Pins passen zur Aufgabe", () => {
  assert.equal(pinFits("xiao-esp32s3", 1, "analog"), true);
  assert.equal(pinFits("esp32-devkit-v1", 34, "pullup"), false);
  assert.equal(pinFits("esp32-devkit-v1", 34, "analog"), true);
  assert.equal(pinFits("unbekannt", 99, "pwm"), true);
  assert.match(checkParts(emptyGenerator, [part("analog", "a", { pin: 25 })], {}, "esp32-devkit-v1", "esp32:esp32:esp32").warnings[0], /WLAN/);
});

test("liest alte und beschädigte Projektdateien", () => {
  assert.deepEqual(readGenerator({}).parts, []);
  assert.deepEqual(readParts([null, { type: "unbekannt", name: "x" }, { type: "constructor", name: "x" }, { type: "led" }]), []);
  assert.deepEqual(readParts([{ type: "relay", name: "r" }]), [{ type: "relay", name: "r", pins: {}, options: { inverted: true } }]);
  assert.deepEqual(partLibraries([part("bme280", "a", {}), part("oled", "b", {}), part("led", "c", {})]),
    ["Adafruit BME280 Library", "Adafruit Unified Sensor", "Adafruit BusIO", "Adafruit SSD1306", "Adafruit GFX Library"]);
});

test("der Sketch bindet Bauteile und Update ein und wieder aus", () => {
  const target = { board: xiao[0], fqbn: xiao[1], pins: {} };
  const result = generate({ ...emptyGenerator, parts: [part("led", "lampe", { pin: 1 })], ota: true }, target, []);
  assert.deepEqual(result.hooks.map(hook => hook.call), ["core_studio_parts::begin();", "core_studio_ota::begin();"]);
  assert.match(generate({ ...emptyGenerator, ota: true }, { board: "uno", fqbn: "arduino:avr:uno", pins: {} }, []).errors[0], /ESP32/);
  assert.equal(otaCode(false, "//"), "");
});

test("Adressen im Heimnetz", () => {
  for (const good of ["192.168.1.50", "mein-esp.local", "esp32s3-a1b2c3"]) assert.equal(validAddress(good), true, good);
  for (const bad of ["", "-r", "a b", "http://x", "a..b", "esp;dir", "x-"]) assert.equal(validAddress(bad), false, bad);
});
