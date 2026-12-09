// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { appendText, applyPins, parsePin } from "../src/simulator-data.ts";

test("liest die Pin-Meldungen des Simulators", () => {
  assert.deepEqual(parsePin("5 O 1"), { pin: 5, kind: "O", value: 1 });
  assert.deepEqual(parsePin("34 A 2048\r"), { pin: 34, kind: "A", value: 2048 });
  for (const line of ["", "5 X 1", "O 1", "5 O", "Hallo 5 O 1"]) assert.equal(parsePin(line), undefined);
});

test("neue Meldungen ersetzen nur ihren eigenen Pin", () => {
  const pins = applyPins({ 2: { pin: 2, kind: "U", value: 1 } }, ["5 O 1", "Unsinn", "5 O 0"]);
  assert.deepEqual(pins, { 2: { pin: 2, kind: "U", value: 1 }, 5: { pin: 5, kind: "O", value: 0 } });
});

test("Text wächst zeilenweise und verliert Farbcodes", () => {
  let lines = appendText([""], "Hallo ");
  lines = appendText(lines, "Welt\r\n\u001b[0;32mI (29) boot\u001b[0m\r\nRest");
  assert.deepEqual(lines, ["Hallo Welt", "I (29) boot", "Rest"]);
  assert.deepEqual(appendText(lines, "\r\n"), ["Hallo Welt", "I (29) boot", "Rest", ""]);
});

test("ein über zwei Meldungen verteiltes Zeilenende oder Farbcode bleibt ganz", () => {
  assert.deepEqual(appendText(appendText([""], "eins\r"), "\nzwei"), ["eins", "zwei"]);
  assert.deepEqual(appendText(appendText([""], "\u001b[0;3"), "2mgrün"), ["grün"]);
});

test("behält nur die letzten 1000 Zeilen", () => {
  const lines = appendText([""], Array.from({ length: 1500 }, (_, index) => `Zeile ${index}\n`).join(""));
  assert.equal(lines.length, 1000);
  assert.equal(lines.at(-2), "Zeile 1499");
});
