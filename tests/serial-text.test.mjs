// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { clock, readPrefs, remember } from "../src/serial-text.ts";

test("the time of a line has milliseconds", () => {
  assert.equal(clock(new Date(2026, 11, 29, 4, 3, 7, 45).getTime()), "04:03:07.045");
});

test("damaged or old settings fall back to the defaults", () => {
  const defaults = { follow: true, times: false, end: "nl" };
  for (const text of [null, "{kaputt", "null", '{"end":"toString"}']) assert.deepEqual(readPrefs(text), defaults);
  assert.deepEqual(readPrefs('{"follow":false,"times":true,"end":"crlf"}'), { follow: false, times: true, end: "crlf" });
});

test("sent texts are remembered once in a row", () => {
  assert.deepEqual(remember(["an"], "an"), ["an"]);
  assert.deepEqual(remember(["an"], ""), ["an"]);
  assert.deepEqual(remember(["an"], "aus"), ["an", "aus"]);
});
