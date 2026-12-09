// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { axis, csv, newRecorder, parseValues, record, thin } from "../src/plotter.ts";
import { projectDoc } from "../src/projectdoc.ts";
import { buildLanes } from "../src/multiflash.ts";
import { isDiagLine, parseCycle, parseTask } from "../src/diag-lines.ts";
import { generate, peersOf } from "../src/generated.ts";
import { emptyGenerator } from "../src/generator.ts";
import { bindable, outputFor, readBindings } from "../src/live-keys.ts";
import { kilobytes, memoryUse, percent } from "../src/memory.ts";
import { findVariables } from "../src/variables.ts";

test("variables of a sketch are listed with type, value and line", () => {
  const found = findVariables("a.ino", `static const int a = 5, b;
String name = "x = y";
float werte[10] = {1};
int *zeiger;
Adafruit_X pixel(10, 5);
void f();
extern int fremd;
namespace n { volatile bool c; }
struct S { int feld; };
void setup() { int lokal; }`);
  assert.deepEqual(found.map(({ name, type, value, line }) => [name, type, value, line]), [
    ["a", "static const int", "5", 1], ["b", "static const int", "", 1], ["name", "String", '"x = y"', 2], ["werte[10]", "float", "{1}", 3],
    ["*zeiger", "int", "", 4], ["pixel(10, 5)", "Adafruit_X", "", 5], ["c", "volatile bool", "", 8],
  ]);
  assert.equal(found[0].constant, true);
});

test("memory use is read from German and English builds", () => {
  const german = "Der Sketch verwendet 1001380 Bytes (29%) des Programmspeicherplatzes. Das Maximum sind 3342336 Bytes.\nGlobale Variablen verwenden 208 Bytes (10%) des dynamischen Speichers, 1840 Bytes für lokale Variablen verbleiben. Das Maximum sind 2048 Bytes.";
  assert.deepEqual(memoryUse(german), { flash: { used: 1001380, total: 3342336 }, ram: { used: 208, total: 2048 } });
  const english = "Sketch uses 1644 bytes (5%) of program storage space. Maximum is 32256 bytes.";
  assert.deepEqual(memoryUse(english), { flash: { used: 1644, total: 32256 }, ram: undefined });
  const idf = "hallo_idf.bin binary size 0x34e10 bytes. Smallest app partition is 0x100000 bytes. 0xcb1f0 bytes (79%) free.";
  assert.deepEqual(memoryUse(idf), { flash: { used: 216592, total: 1048576 }, ram: undefined });
  assert.deepEqual(memoryUse("Fehler"), { flash: undefined, ram: undefined });
  assert.equal(percent({ used: 208, total: 2048 }), 10);
  assert.equal(kilobytes(1001380), "978 KB");
});

test("task and cycle reports are read strictly", () => {
  assert.deepEqual(parseTask("CS_TASK,IDLE0,1,0,0,732,951"), { name: "IDLE0", state: "bereit", priority: 0, core: "0", stack: 732, load: 95.1 });
  assert.equal(parseTask("CS_TASK,loopTask,0,1,-1,5000,-1").load, undefined);
  assert.equal(parseTask("CS_TASK,a,b"), undefined);
  assert.deepEqual(parseCycle("CS_CYCLE,blinken,100000,100012,35"), { name: "blinken", wanted: 100000, cycle: 100012, run: 35 });
  assert.equal(isDiagLine("CS_PIN,2,d,1"), true);
  assert.equal(isDiagLine("Hallo CS_PIN"), false);
});

test("keys switch outputs while held or by toggling", () => {
  const hold = { input: "KeyA", gpio: 2, mode: "hold" };
  assert.deepEqual([outputFor(hold, true, 1), outputFor(hold, false, 1)], [1, 0]);
  const toggle = { ...hold, mode: "toggle" };
  assert.deepEqual([outputFor(toggle, true, 0), outputFor(toggle, true, 1), outputFor(toggle, false, 1)], [1, 0, undefined]);
  assert.equal(bindable("Escape"), false);
  assert.deepEqual(readBindings("kaputt"), []);
  assert.deepEqual(readBindings(JSON.stringify([hold, { input: "F5", gpio: 1, mode: "hold" }])), [hold]);
});

test("generated files disappear when their feature is switched off", () => {
  const target = { board: "xiao-esp32s3", fqbn: "esp32:esp32:XIAO_ESP32S3", pins: {} };
  const devices = [{ uid: "a", name: "Empfänger", stationMac: "84:FC:E6:01:AB:CD" }];
  const on = { ...emptyGenerator, diagnostics: true, peers: ["a"] };
  const result = generate(on, target, peersOf(on, devices));
  assert.deepEqual(result.hooks.map(hook => hook.file), ["core_studio_espnow.h", "core_studio_diag.h"]);
  const off = generate(emptyGenerator, target, []);
  assert.deepEqual([off.hooks, Object.values(off.files)], [[], ["", "", "", "", ""]]);
  const lost = { ...emptyGenerator, peers: ["weg"] };
  assert.equal(generate(lost, target, peersOf(lost, devices)).errors.length, 1);
});

test("the plotter reads numbers and ignores text", () => {
  assert.deepEqual(parseValues("temp:21.5, feuchte:40"), [["temp", 21.5], ["feuchte", 40]]);
  assert.deepEqual(parseValues("temp:21.5 feuchte:40"), [["temp", 21.5], ["feuchte", 40]]);
  assert.deepEqual(parseValues("1 2,-3e2"), [["Wert 1", 1], ["Wert 2", 2], ["Wert 3", -300]]);
  assert.deepEqual(parseValues(">x:7"), [["x", 7]]);
  assert.deepEqual(parseValues("CS_PIN,5,a,1800"), [["GPIO 5", 1800]]);
  for (const line of ["Hallo Welt", "Start: ok", "[12] Taste: nein", "CS_TASK,IDLE,1,0,0,732,951", ""]) assert.deepEqual(parseValues(line), [], line);
});

test("the recorder keeps a window and stops after its trigger", () => {
  const recorder = newRecorder();
  for (let t = 0; t <= 100; t += 10) record(recorder, `a:${t}`, t, 50);
  assert.equal(recorder.points[0].t, 50);
  recorder.trigger = { channel: "a", level: 5, edge: "rise" };
  recorder.state = "armed";
  record(recorder, "a:120", 110, 50);
  assert.equal(recorder.state, "armed");
  record(recorder, "a:0", 120, 50);
  record(recorder, "a:9", 130, 50);
  assert.equal(recorder.state, "triggered");
  record(recorder, "a:9", 160, 50);
  assert.equal(recorder.state, "stopped");
  record(recorder, "a:9", 170, 50);
  assert.equal(recorder.points.at(-1).t, 160);
  assert.equal(csv({ ...newRecorder(), channels: ["a;b", "c"], points: [{ t: 5, values: { "a;b": 1 } }, { t: 7, values: { c: 2 } }] }), 'Zeit in ms;"a;b";c\r\n0.0;1;\r\n2.0;;2\r\n');
});

test("axis steps are round and peaks survive thinning", () => {
  assert.deepEqual(axis(0, 4095), [0, 2000, 4000, 6000]);
  assert.deepEqual(axis(5, 5), [4, 4.5, 5, 5.5, 6]);
  const points = Array.from({ length: 1000 }, (_, t) => ({ t, value: t === 333 ? 99 : 0 }));
  const kept = thin(points, 50);
  assert.ok(kept.length <= 100 && kept.some(point => point.value === 99));
});

test("the project documentation lists what is configured", () => {
  const settings = { version: 1, board: "xiao-esp32s3", pins: {}, xiaoPins: { 2: { mode: "pullup", name: "Taster|1" } }, layouts: [], activeLayout: "", arduinoTools: {}, libraries: { NeoPixel: "1.0.0" },
    generator: { tasks: [{ name: "messen", kind: "cyclic", period: 100, priority: 1, stack: 4096, core: -1 }], peers: ["b"] } };
  const text = projectDoc("Funk", [{ name: "Sender", board: "XIAO", settings }], { b: "Empfänger" });
  for (const part of ["# Funk", "| 2 | Taster\\|1 | Eingang mit Pull-up |", "| messen | Zyklisch | 100 ms | 1 | 4096 B | egal |", "- Empfänger", "- NeoPixel 1.0.0"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /### Ressourcen/);
});

test("builds for one board share a lane", () => {
  const row = (name, board) => ({ target: { name, path: name, board, device: null }, address: "", auto: false, blocker: "" });
  const rows = [row("a", "x"), row("b", "y"), row("c", "x"), row("d", "z")];
  const lanes = buildLanes(rows, 2);
  assert.deepEqual(lanes.map(lane => lane.map(entry => entry.target.name)), [["a", "c"], ["b", "d"]]);
  assert.equal(buildLanes(rows, 1).length, 1);
  assert.equal(buildLanes(rows.slice(0, 1), 3).length, 1);
});
