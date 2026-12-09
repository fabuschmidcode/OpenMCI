// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { buildLabel, printableHeight, shortMac, tapes, truncate } from "../src/label.ts";

const tx = { name: "ESP-Now TX", id: "TX-01", role: "ESP-Now Fernsteuerung · Sender", mac: "84:FC:E6:01:AB:CD" };
const all = { role: true, id: true, mac: true };

test("label height follows the tape width at 180 dpi", () => {
  for (const tape of tapes) assert.equal(buildLabel(tx, tape, all).height, printableHeight[tape]);
});

test("label shows name, role and ID with short MAC", () => {
  const label = buildLabel(tx, 12, all);
  assert.deepEqual(label.lines, ["ESP-Now TX", "ESP-Now Fernsteuerung · Sender", "ID TX-01 · MAC …01:AB:CD"]);
  assert.match(label.svg, /^<svg [^>]*width="\d+" height="70"/);
  assert.ok(label.width > label.height);
});

test("fields can be switched off and 9 mm keeps one detail line", () => {
  assert.deepEqual(buildLabel(tx, 12, { role: false, id: true, mac: false }).lines, ["ESP-Now TX", "ID TX-01"]);
  assert.equal(buildLabel(tx, 9, all).lines.length, 2);
});

test("long names are shortened and text is escaped", () => {
  const label = buildLabel({ ...tx, name: "Ein sehr langer Gerätename für Tests", role: "<RX> & TX" }, 18, all);
  assert.equal(label.lines[0].length, 24);
  assert.ok(label.lines[0].endsWith("…"));
  assert.match(label.svg, /&lt;RX&gt; &amp; TX/);
  assert.equal(truncate("  a   b ", 10), "a b");
});

test("short MAC uses the last three bytes and ignores invalid values", () => {
  assert.equal(shortMac("84fce601abcd"), "01:AB:CD");
  assert.equal(shortMac("84-FC-E6-01-AB-CD"), "01:AB:CD");
  assert.equal(shortMac("zz"), "");
});
