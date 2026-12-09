// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagnostics } from "../src/diagnostics.ts";

const log = [
  "C:\\x\\Sender\\Sender.ino:14:3: error: 'FEHLER' was not declared in this scope",
  "C:\\lib\\Other.cpp:2:1: error: elsewhere",
  "/tmp/Sender.ino:5:9: fatal error: WiFi.h: No such file",
  "exit status 1",
].join("\n");

test("only errors of the main sketch are listed", () => {
  assert.deepEqual(parseDiagnostics(log, "Sender.ino").map(d => [d.row, d.column, d.message]), [
    [14, 3, "'FEHLER' was not declared in this scope"],
    [5, 9, "WiFi.h: No such file"],
  ]);
});

test("no sketch, no diagnostics", () => {
  assert.deepEqual(parseDiagnostics(log, undefined), []);
});

test("errors of further files of the sketch are listed with their file", () => {
  const found = parseDiagnostics(log, ["C:\\x\\Sender\\Sender.ino", "C:\\x\\Sender\\Other.cpp"]);
  assert.deepEqual(found.map(d => [d.file.split(/[\\/]/).at(-1), d.row]), [["Sender.ino", 14], ["Other.cpp", 2], ["Sender.ino", 5]]);
});
