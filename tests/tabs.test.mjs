// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { addTab, afterClosing, isDirty, resume } from "../src/tabs.ts";

const settings = board => ({ version: 1, board, pins: {}, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {} });
const sketch = source => ({ path: "C:\\S\\S.ino", main: "C:\\S\\S.ino", source });
const doc = (source, original = source, board = "a") => ({ sketch: sketch(original), source, settings: settings(board), originalSettings: settings("a") });

test("unsaved text survives a visit to another tab and keeps its original", () => {
  const kept = doc("edited", "old");
  const shown = resume(kept, sketch("changed outside"), settings("b"));
  assert.equal(shown.source, "edited");
  assert.equal(shown.sketch.source, "old", "saving must still notice the change from outside");
  assert.equal(shown.settings.board, "b");
  assert.ok(isDirty(shown));
});

test("unsaved settings survive while clean text is read again", () => {
  const shown = resume(doc("old", "old", "b"), sketch("new on disk"), settings("a"));
  assert.equal(shown.source, "new on disk");
  assert.equal(shown.settings.board, "b");
});

test("a saved tab always shows the state on disk", () => {
  assert.equal(resume(doc("old"), sketch("new"), settings("a")).source, "new");
  assert.equal(resume(undefined, sketch("new"), settings("a")).source, "new");
});

test("tabs keep their order and the neighbour follows a closed one", () => {
  assert.deepEqual(addTab(["a", "b"], "a"), ["a", "b"]);
  assert.deepEqual(addTab(["a"], "b"), ["a", "b"]);
  assert.equal(afterClosing(["a", "b", "c"], "b", ["b"]), "c");
  assert.equal(afterClosing(["a", "b", "c"], "c", ["c", "b"]), "a");
  assert.equal(afterClosing(["a", "b"], "a", ["b"]), "a");
  assert.equal(afterClosing(["a"], "a", ["a"]), undefined);
});
