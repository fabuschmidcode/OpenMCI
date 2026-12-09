// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { diffLines, diffSummary } from "../src/text-diff.ts";

const kinds = lines => lines.map(line => `${line.kind[0]}:${line.text}`);

test("identical text has only unchanged lines", () => {
  const lines = diffLines("a\nb", "a\nb");
  assert.deepEqual(kinds(lines), ["s:a", "s:b"]);
  assert.deepEqual(diffSummary(lines), { added: 0, removed: 0 });
});

test("finds a changed line between unchanged ones", () => {
  const lines = diffLines("setup\npinMode(2, OUTPUT);\nloop", "setup\npinMode(4, OUTPUT);\nloop");
  assert.deepEqual(kinds(lines), ["s:setup", "d:pinMode(2, OUTPUT);", "a:pinMode(4, OUTPUT);", "s:loop"]);
  assert.deepEqual(diffSummary(lines), { added: 1, removed: 1 });
});

test("handles insertions, deletions and Windows line endings", () => {
  assert.deepEqual(kinds(diffLines("a\r\nc", "a\nb\nc")), ["s:a", "a:b", "s:c"]);
  assert.deepEqual(kinds(diffLines("a\nb\nc", "a\nc")), ["s:a", "d:b", "s:c"]);
  assert.deepEqual(kinds(diffLines("", "x")), ["d:", "a:x"]);
});

test("keeps line numbers of both sides", () => {
  const lines = diffLines("a\nb\nc", "a\nx\nb\nc");
  assert.deepEqual(lines.find(line => line.text === "c"), { kind: "same", text: "c", old: 3, new: 4 });
  assert.deepEqual(lines.find(line => line.text === "x"), { kind: "add", text: "x", new: 2 });
});
