// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boardPins, layoutFor } from "../src/board-pins.ts";
import { draftBoard, ownExtension, registerBoards } from "../src/extensions.ts";
import { builtInTemplates } from "../src/templates.ts";
import { checkGenerator, missingFunctions } from "../src/generator.ts";
import { readLayouts, removeLayout, setStartLayout, startLayout, storeLayout } from "../src/layouts.ts";
import { english, t } from "../src/i18n.ts";

const draft = { name: "Mein Steuergerät", chip: "ESP32-S3", fqbn: "esp32:esp32:esp32s3", left: "3V3\nGND\nD0 = 1\n2", right: "5V\nGPIO 19\n26" };
const memory = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
};

test("own boards take the abilities of their chip", () => {
  const { board, problems } = draftBoard(draft);
  assert.deepEqual(problems, []);
  assert.equal(board.id, "eigen-mein-steuergerat");
  assert.deepEqual(board.pins.headers, [["3V3", "GND", 1, 2], ["5V", 19, 26]]);
  assert.equal(board.pins.printed[1], "D0");
  assert.deepEqual(board.pins.editable, [1, 2], "USB and flash pins are not free");
  assert.equal(board.pins.checked, false);
});

test("board drafts name every mistake", () => {
  const wrong = draftBoard({ ...draft, name: "", fqbn: "arduino:avr:uno", left: "quatsch\n1\n1\n60" }).problems.join(" ");
  for (const part of ["Namen", "ESP32-Board", "quatsch", "zweimal", "GPIO 60"]) assert.match(wrong, new RegExp(part));
  assert.ok(draftBoard({ ...draft, chip: "ESP8266" }).problems.length);
});

test("boards of extensions appear and disappear again", () => {
  const { board } = draftBoard(draft);
  const boards = [{ id: "esp32", name: "ESP32", fqbn: "esp32:esp32:esp32" }];
  const loaded = [{ file: "a.json", error: null, extension: { ...ownExtension([]), boards: [board] } }, { file: "b.json", error: "kaputt", extension: null }];
  registerBoards(loaded, boards);
  registerBoards(loaded, boards);
  assert.equal(boards.length, 2);
  assert.ok(layoutFor(board.id));
  const { headers, ...incomplete } = board.pins;
  registerBoards([{ ...loaded[0], extension: { ...loaded[0].extension, boards: [{ ...board, pins: incomplete }] } }], boards);
  assert.equal(boards.length, 1, "a board without complete pin data is left out");
  registerBoards(loaded, boards);
  registerBoards([], boards);
  assert.equal(boards.length, 1);
  assert.equal(boardPins[board.id], undefined);
});

test("templates fit together with their configuration", () => {
  assert.equal(new Set(builtInTemplates.map(entry => entry.name)).size, builtInTemplates.length);
  for (const { name, source, generator } of builtInTemplates) {
    assert.match(source, /void setup\(\)[\s\S]*void loop\(\)/, name);
    assert.doesNotMatch(source, /ß/, name);
    if (generator) {
      assert.deepEqual(missingFunctions(generator.tasks, [source]), [], name);
      assert.deepEqual(checkGenerator(generator, {}, "xiao-esp32s3", "esp32:esp32:XIAO_ESP32S3").errors, [], name);
    }
  }
});

test("window layouts survive broken data", () => {
  const store = memory();
  store.setItem("core-studio.window-layouts.v1", "{kaputt");
  assert.deepEqual(readLayouts(store), []);
  const layout = { name: "B", sidebarOpen: true, panelOpen: false, panelTab: "serial", panelHeight: 220 };
  storeLayout(store, layout);
  storeLayout(store, { ...layout, name: "A" });
  assert.deepEqual(storeLayout(store, { ...layout, panelHeight: 300 }).map(entry => [entry.name, entry.panelHeight]), [["A", 220], ["B", 300]]);
  setStartLayout(store, "B");
  assert.equal(startLayout(store).panelHeight, 300);
  removeLayout(store, "B");
  assert.equal(startLayout(store), undefined);
});

test("every text shown through the catalogue has an English version", () => {
  const files = ["ui/ActivityBar", "ui/Toolbar", "ui/StatusBar", "ui/BottomPanel", "ui/ConnectionPanel", "pages/WelcomePage", "pages/SettingsPage"];
  for (const file of files) {
    const text = readFileSync(new URL(`../src/${file}.tsx`, import.meta.url), "utf8");
    for (const [, german] of text.matchAll(/\bt\("([^"]+)"\)/g)) assert.ok(english[german], `${file}: ${german}`);
  }
  assert.equal(t("Kompilieren"), "Kompilieren", "German is the default");
});
