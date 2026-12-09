// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { planFlash, portBeforeUpload } from "../src/multiflash.ts";

const at = map => address => map[address];
const tx = { name: "Sender", path: "tx.ino", board: "xiao-esp32s3", device: "tx" };
const rx = { name: "Empfänger", path: "rx.ino", board: "esp32-devkit-v1", device: "rx" };
const free = { name: "Frei", path: "free.ino", board: "esp32-devkit-v1", device: null };
const brief = rows => rows.map(row => [row.address, row.auto, row.blocker]);

test("finds the port of every assigned ESP on its own", () => {
  const rows = planFlash([tx, rx], {}, ["COM3", "COM4"], at({ COM3: "rx", COM4: "tx" }), true);
  assert.deepEqual(brief(rows), [["COM4", true, ""], ["COM3", true, ""]]);
});

test("a build without upload needs a board but no port", () => {
  const rows = planFlash([tx, { ...rx, board: null }], {}, [], at({}), false);
  assert.deepEqual(brief(rows), [["", false, ""], ["", false, "Kein Board gewählt"]]);
});

test("blocks targets whose ESP is missing or that have no port", () => {
  const rows = planFlash([tx, free], {}, ["COM3"], at({}), true);
  assert.deepEqual(rows.map(row => row.blocker), ["Zugeordneter ESP ist nicht angeschlossen", "Port wählen oder ESP zuordnen"]);
});

test("a port picked by hand wins, but never twice and never over another registered ESP", () => {
  const ports = ["COM3", "COM4", "COM5"];
  const uid = at({ COM3: "rx", COM4: "tx" });
  assert.deepEqual(brief(planFlash([tx, free], { "free.ino": "COM5" }, ports, uid, true)),
    [["COM4", true, ""], ["COM5", false, ""]]);
  assert.deepEqual(planFlash([tx, free], { "free.ino": "COM4" }, ports, uid, true).map(row => row.blocker),
    ["Port ist mehrfach gewählt", "Port ist mehrfach gewählt"]);
  assert.deepEqual(brief(planFlash([tx], { "tx.ino": "COM3" }, ports, uid, true)),
    [["COM3", false, "Am Port steckt ein anderer ESP"]]);
  // An unregistered port is accepted for an assigned ESP that has no USB identity.
  assert.deepEqual(brief(planFlash([tx], { "tx.ino": "COM5" }, ["COM5"], at({}), true)), [["COM5", false, ""]]);
});

test("a hand-picked port that was unplugged falls back to the assigned ESP", () => {
  assert.deepEqual(brief(planFlash([tx], { "tx.ino": "COM9" }, ["COM4"], at({ COM4: "tx" }), true)), [["COM4", true, ""]]);
});

test("an ambiguous ESP is not chosen automatically", () => {
  assert.equal(planFlash([tx], {}, ["COM3", "COM4"], at({ COM3: "tx", COM4: "tx" }), true)[0].address, "");
});

test("before the upload the assigned ESP is followed to a new port", () => {
  const [row] = planFlash([tx], {}, ["COM4"], at({ COM4: "tx" }), true);
  assert.equal(portBeforeUpload(row, ["COM7"], at({ COM7: "tx" })), "COM7");
  assert.equal(portBeforeUpload(row, ["COM4"], at({ COM4: "rx" })), "");
  assert.equal(portBeforeUpload(row, [], at({})), "");
  const [manual] = planFlash([free], { "free.ino": "COM5" }, ["COM5"], at({}), true);
  assert.equal(portBeforeUpload(manual, ["COM5", "COM6"], at({})), "COM5");
  assert.equal(portBeforeUpload(manual, ["COM6"], at({})), "");
});
