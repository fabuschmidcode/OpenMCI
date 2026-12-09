// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { backupName, isAutomatic, nextVersionName, projectNameError, sketchFolderName } from "../src/library.ts";

test("a sketch name becomes a folder name the Arduino tools accept", () => {
  assert.equal(sketchFolderName(" Empfänger "), "Empfaenger");
  assert.equal(sketchFolderName("Debug - Test 2"), "Debug_Test_2");
  assert.equal(sketchFolderName("Fuß/Café!"), "FussCafe");
  assert.equal(sketchFolderName("§§"), "");
  assert.equal(sketchFolderName("x".repeat(80)).length, 64);
});

test("project names are checked before anything is created", () => {
  assert.equal(projectNameError("ESP-Now Fernbedienung", []), undefined);
  assert.match(projectNameError("  ", []), /Namen/);
  assert.match(projectNameError("a/b", []), /Erlaubt/);
  assert.match(projectNameError("..", []), /Erlaubt/);
  assert.match(projectNameError("funk", ["Funk"]), /gibt es hier schon/);
  assert.match(projectNameError("x".repeat(65), []), /64/);
});

test("version names continue the row and skip automatic backups", () => {
  assert.equal(nextVersionName([]), "V1");
  assert.equal(nextVersionName(["V1", "v7", "auto_20261203_174501", "Messe"]), "V8");
  assert.equal(backupName(new Date(2026, 11, 3, 17, 45, 1)), "auto_20261203_174501");
  assert.ok(isAutomatic(backupName()));
  assert.ok(!isAutomatic("V2"));
});

test("library paths name projects inside folders", async () => {
  const { isInside, joinPath, leafName, namesIn, parentFolder, showPath, sortVersions } = await import("../src/library.ts");
  assert.equal(leafName("ESP/Funk/ESP Now"), "ESP Now");
  assert.equal(parentFolder("ESP/Funk/ESP Now"), "ESP/Funk");
  assert.equal(parentFolder("Lose"), "");
  assert.equal(joinPath("", "Lose"), "Lose");
  assert.equal(joinPath("ESP", "Funk"), "ESP/Funk");
  assert.equal(showPath("ESP/Funk"), "ESP › Funk");
  assert.ok(isInside("ESP/Funk/ESP Now", "ESP"));
  assert.ok(!isInside("ESP2/Funk", "ESP"));
  assert.deepEqual(namesIn("ESP", ["ESP", "ESP/Funk", "ESP/Funk/Tief", "ESP/Licht", "Lose"]), ["Funk", "Licht"]);
  assert.deepEqual(namesIn("", ["ESP", "ESP/Funk", "Lose"]), ["ESP", "Lose"]);
  assert.deepEqual(sortVersions(["V1", "V10", "V2", "auto_1"]), ["V10", "V2", "V1", "auto_1"]);
  const { canMoveTo } = await import("../src/library.ts");
  assert.ok(canMoveTo("ESP/Funk", ""));
  assert.ok(canMoveTo("Lose", "ESP/Funk"));
  assert.ok(!canMoveTo("ESP/Funk", "ESP"));
  assert.ok(!canMoveTo("Lose", ""));
  assert.ok(!canMoveTo("ESP", "ESP"));
  assert.ok(!canMoveTo("ESP", "ESP/Funk"));
  assert.ok(projectNameError("Sketches", []));
  assert.ok(projectNameError("funk", ["Funk"]));
});
