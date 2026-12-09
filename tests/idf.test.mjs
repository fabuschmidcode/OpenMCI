// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { chosenInstall, idfBuildBlocker, idfChips } from "../src/idf.ts";

const installs = [{ path: "C:/idf/v5.3.1", version: "5.3.1" }, { path: "C:/idf/v5.1.4", version: "5.1.4" }];

test("chooses the newest installation or the wished version", () => {
  assert.equal(chosenInstall("", installs).version, "5.3.1");
  assert.equal(chosenInstall("5.1", installs).version, "5.1.4");
  assert.equal(chosenInstall(" 5.1.4 ", installs).version, "5.1.4");
  assert.equal(chosenInstall("5.1.40", installs), undefined);
});

test("explains what blocks an ESP-IDF build", () => {
  assert.equal(idfBuildBlocker("", "", installs), "Wähle zuerst den ESP-IDF-Chip");
  assert.equal(idfBuildBlocker("esp32s3", "", undefined), "ESP-IDF-Installationen werden gesucht");
  assert.equal(idfBuildBlocker("esp32s3", "", []), "ESP-IDF ist nicht installiert");
  assert.equal(idfBuildBlocker("esp32s3", "4.4", installs), "ESP-IDF 4.4 ist nicht installiert");
  assert.equal(idfBuildBlocker("esp32s3", "5.3", installs), undefined);
  assert.ok(idfChips.includes("esp32c6"));
});
