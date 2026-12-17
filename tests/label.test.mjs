// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { boardLength, buildLabel, printableHeight, shortMac, tapes, truncate } from "../src/label.ts";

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

test("short code alone replaces all other lines", () => {
  const only = { ...all, shortOnly: true };
  assert.deepEqual(buildLabel({ ...tx, short: " TX1 " }, 12, only).lines, ["TX1"]);
  assert.deepEqual(buildLabel({ ...tx, short: "ABCDEF" }, 6, only).lines, ["ABCD"]);
  // Without a code the normal label is kept.
  assert.equal(buildLabel(tx, 12, only).lines.length, 3);
  assert.equal(buildLabel({ ...tx, short: "TX1" }, 12, all).lines[0], "ESP-Now TX");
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

test("a length limit shrinks the text and then cuts it", () => {
  const free = buildLabel(tx, 12, all);
  const short = buildLabel(tx, 12, all, 20);
  assert.ok(free.width > 142);
  assert.ok(short.width <= 142, "20 mm are 142 pixels at 180 dpi");
  assert.equal(short.height, free.height);
  assert.equal(short.lines.length, 3);
  assert.ok(short.lines[1].endsWith("…"));
  for (const size of short.svg.match(/font-size="\d+"/g)) assert.ok(Number(size.match(/\d+/)[0]) >= 12);
  assert.deepEqual(buildLabel(tx, 12, all, 200), free);
});

test("6 mm tape shows the name only and small boards get short labels", () => {
  assert.deepEqual(buildLabel(tx, 6, all).lines, ["ESP-Now TX"]);
  assert.equal(boardLength("compact"), 20);
  assert.equal(boardLength("devkit"), 45);
  assert.equal(boardLength(undefined), 0);
});
