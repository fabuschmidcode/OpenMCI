// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { initialTheme } from "../src/theme.ts";

test("saved theme wins over the system setting", () => {
  assert.equal(initialTheme("light", false), "light");
  assert.equal(initialTheme("dark", true), "dark");
});

test("first start follows the system, dark by default", () => {
  assert.equal(initialTheme(null, true), "light");
  assert.equal(initialTheme(null, false), "dark");
  assert.equal(initialTheme("rubbish", false), "dark");
});
