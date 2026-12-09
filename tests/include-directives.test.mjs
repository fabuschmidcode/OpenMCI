// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { includedHeaders } from "../src/include-directives.ts";

test("finds real and complete include directives once", () => {
  const source = [
    "#include <ArduinoJson.h>",
    '#include "Adafruit_Sensor.h"',
    "#include <ArduinoJson.h>",
    "// #include <Comment.h>",
    "/*", "#include <Disabled.h>", "*/",
    "#include <driver/gpio.h>",
    "#include <Incomplete.h",
  ].join("\n");
  assert.deepEqual(includedHeaders(source), ["ArduinoJson.h", "Adafruit_Sensor.h"]);
});
