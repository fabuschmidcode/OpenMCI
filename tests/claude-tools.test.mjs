// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { layoutFor } from "../src/board-pins.ts";
import { buildReport, replaceOnce, runClaudeTool, tail } from "../src/claude-tools.ts";

const folder = "C:\\P\\Sketches\\Blink\\";
const main = `${folder}Blink.ino`;
function studio(changes = {}) {
  const disk = { [main]: "int a;\r\nint b;\r\n", [`${folder}wlan_geheim.h`]: "geheim" };
  const did = [];
  const app = {
    sketch: { main, idf: false, files: Object.keys(disk).map(path => ({ path, name: path.split("\\").at(-1) })) },
    board: "esp32s3", boards: [{ id: "esp32s3", name: "ESP32-S3", fqbn: "x" }],
    groups: [{ name: "Lampe", versions: [], targets: [{ name: "Blink", path: main, board: null, device: null }] }],
    facts: {}, blocked: {},
    serial: { connected: false, status: "Getrennt", lines: [], disconnect: async () => {} },
    simulator: { running: false, message: "", lines: [], pins: {}, send() {}, setPin() {}, stop() {} },
    read: async path => disk[path], write: async (path, text) => { disk[path] = text; },
    addFile: async name => { disk[folder + name] = ""; return folder + name; },
    create: async (...args) => { did.push(["create", ...args]); }, open: async path => { did.push(["open", path]); }, setBoard: async id => { did.push(["board", id]); },
    compile: async () => ({ success: false, output: "x\nBlink.ino:3:5: error: kaputt\nexit 1" }), simulate: async () => undefined, upload: async () => undefined,
    searchLibraries: async () => [], installLibrary: async () => undefined, saveVersion: async () => {},
    layout: layoutFor("xiao-esp32s3"), setPins: async pins => { did.push(["pins", pins]); },
    ...changes,
  };
  const seen = new Map();
  return { disk, did, call: (tool, args = {}) => runClaudeTool(tool, args, app, seen) };
}

test("every described tool exists", async () => {
  for (const { name } of JSON.parse(readFileSync(new URL("../src/claude-tools.json", import.meta.url)))) {
    await studio().call(name).catch(error => assert.doesNotMatch(error.message, /Unbekanntes Werkzeug/, name));
  }
  await assert.rejects(studio().call("format_c"), /Unbekanntes Werkzeug/);
});

test("edits one place and keeps the line ends", async () => {
  const { call, disk } = studio();
  await call("edit_file", { old_text: "int a;\n", new_text: "int $&;\n" });
  assert.equal(disk[main], "int $&;\r\nint b;\r\n");
  assert.throws(() => replaceOnce("aa", "a", "b"), /2-mal/);
  assert.throws(() => replaceOnce("aa", "c", "b"), /nicht vor/);
  await assert.rejects(call("edit_file", { old_text: "", new_text: "x" }), /leer/);
});

test("overwrites a whole file only after reading its present text", async () => {
  const { call, disk } = studio();
  await assert.rejects(call("write_file", { file: "Blink.ino", text: "neu" }), /read_file/);
  assert.equal(await call("read_file"), "int a;\nint b;\n");
  disk[main] = "vom Benutzer geändert";
  await assert.rejects(call("write_file", { file: "blink.ino", text: "neu" }), /read_file/);
  await call("read_file");
  await call("write_file", { file: "Blink.ino", text: "neu" });
  await call("write_file", { file: "Blink.ino", text: "noch neuer" });
  assert.equal(disk[main], "noch neuer");
  await call("write_file", { file: "hilfe.h", text: "#pragma once" });
  assert.equal(disk[`${folder}hilfe.h`], "#pragma once");
});

test("passwords and files outside the sketch stay out of reach", async () => {
  const { call } = studio();
  for (const file of ["wlan_geheim.h", "WLAN_GEHEIM.H", "src\\wlan_geheim.h", `${folder}wlan_geheim.h`]) {
    await assert.rejects(call("read_file", { file }), /gesperrt/);
    await assert.rejects(call("write_file", { file, text: "" }), /gesperrt/);
  }
  await assert.rejects(call("read_file", { file: "C:\\Windows\\win.ini" }), /gibt es im offenen Sketch nicht/);
});

test("finds sketches and knows new projects", async () => {
  const { call, did } = studio();
  await call("open_sketch", { project: "lampe", sketch: "BLINK" });
  await call("create_sketch", { project: "lampe", sketch: "Zwei" });
  await call("create_sketch", { project: "Neu", sketch: "Eins" });
  assert.deepEqual(did, [["open", main], ["create", "Lampe", "Zwei", false], ["create", "Neu", "Eins", true]]);
  await assert.rejects(call("create_sketch", { project: "Neu", sketch: "../x" }), /Name des Sketches/);
  await assert.rejects(call("set_board", { board: "toaster" }), /list_boards/);
});

test("reports builds and refuses what is blocked or declined", async () => {
  assert.match(await studio().call("compile"), /fehlgeschlagen[^]*Blink\.ino:3:5: error: kaputt/);
  await assert.rejects(studio({ blocked: { compile: "Wähle zuerst ein Board" } }).call("compile"), /Wähle zuerst ein Board/);
  assert.match(await studio().call("upload"), /abgelehnt/);
  await assert.rejects(studio({ sketch: undefined }).call("compile"), /kein Sketch offen/);
  assert.match(buildReport({ success: true, output: "ok" }, "Kompilieren"), /erfolgreich/);
  assert.ok(tail("x".repeat(9000)).length < 8100);
});

test("stores the pins the board offers and names the others", async () => {
  const { call, did } = studio();
  const answer = await call("set_pins", { pins: [{ gpio: 2, mode: "pullup", name: " Taster " }, { gpio: 21, mode: "output", name: "LED" }, { gpio: 3, mode: "dac" }] });
  assert.deepEqual(did, [["pins", { 2: { mode: "pullup", name: "Taster" } }]]);
  assert.match(answer, /^1 Pin [^]*GPIO 21: liegt nicht auf der Stiftleiste[^]*GPIO 3: «dac» geht/);
  await assert.rejects(call("set_pins", { pins: [{ gpio: 2, mode: "eingang" }] }), /gpio und mode/);
  await assert.rejects(studio({ layout: undefined }).call("set_pins", { pins: [] }), /set_board/);
});
