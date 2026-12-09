// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { checkTargetPort, deviceCaption } from "../src/device-target.ts";

const at = map => address => map[address];

test("without an assigned ESP any port is allowed", () => {
  assert.deepEqual(checkTargetPort("", "COM3", ["COM3"], at({})), { state: "free" });
});

test("accepts the selected port when it is the assigned ESP", () => {
  assert.deepEqual(checkTargetPort("tx", "COM3", ["COM3", "COM4"], at({ COM3: "tx", COM4: "rx" })),
    { state: "ok", address: "COM3" });
});

test("suggests switching to the port of the assigned ESP", () => {
  assert.deepEqual(checkTargetPort("tx", "COM4", ["COM3", "COM4"], at({ COM3: "tx", COM4: "rx" })),
    { state: "switch", address: "COM3" });
  assert.deepEqual(checkTargetPort("tx", "", ["COM3"], at({ COM3: "tx" })),
    { state: "switch", address: "COM3" });
});

test("warns when another registered ESP is selected and the assigned one is absent", () => {
  assert.deepEqual(checkTargetPort("tx", "COM4", ["COM4"], at({ COM4: "rx" })),
    { state: "wrong", address: "COM4", found: "rx" });
});

test("reports a missing ESP for unknown or no ports", () => {
  assert.deepEqual(checkTargetPort("tx", "COM5", ["COM5"], at({})), { state: "missing", address: "COM5" });
  assert.deepEqual(checkTargetPort("tx", "", [], at({})), { state: "missing", address: undefined });
  assert.deepEqual(checkTargetPort("tx", "COM9", ["COM5"], at({})), { state: "missing", address: undefined });
});

test("does not guess when the same ESP appears on two ports", () => {
  assert.deepEqual(checkTargetPort("tx", "", ["COM3", "COM7"], at({ COM3: "tx", COM7: "tx" })),
    { state: "missing", address: undefined });
});

test("builds a readable device caption", () => {
  assert.equal(deviceCaption({ name: "ESP-Now TX", id: "TX-01" }), "ESP-Now TX (TX-01)");
  assert.equal(deviceCaption({ name: "Gateway", id: "" }), "Gateway");
  assert.equal(deviceCaption(undefined), "");
});

test("upload warns about a wrong or missing ESP and stays silent otherwise", async () => {
  const { uploadWarning } = await import("../src/device-target.ts");
  const tx = { name: "Sender", id: "TX-01" };
  const rx = { name: "Empfänger", id: "" };
  assert.equal(uploadWarning({ state: "free" }, undefined, undefined), "");
  assert.equal(uploadWarning({ state: "ok", address: "COM3" }, undefined, tx), "");
  assert.equal(uploadWarning({ state: "switch", address: "COM3" }, undefined, tx), "");
  assert.match(uploadWarning({ state: "wrong", address: "COM4", found: "rx" }, rx, tx), /«Empfänger».*«Sender \(TX-01\)»/);
  assert.match(uploadWarning({ state: "wrong", address: "COM4", found: "weg" }, undefined, tx), /ein anderes Gerät/);
  assert.match(uploadWarning({ state: "missing" }, undefined, tx), /«Sender \(TX-01\)» wurde an keinem Port/);
  assert.match(uploadWarning({ state: "missing" }, undefined, undefined), /«unbekannt»/);
});
