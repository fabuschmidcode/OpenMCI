// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { chipPort, devicesWithMac, matchDevice, portKind, preferredNewPort, reconcilePorts, updateVerifiedDevice, usbKey } from "../src/usb-discovery.ts";

const usb = (address, serialNumber) => ({
  address, protocol_label: "Serial", properties: { vid: "303a", pid: "1001", serialNumber },
});

test("recognizes a registered device after a COM change only when its identity is unique", () => {
  const before = usb("COM2", "SERIAL-1");
  const after = usb("COM7", "SERIAL-1");
  const registered = { uid: "one", lastPort: before.address, usbKey: usbKey(before) };
  assert.equal(matchDevice(after, [after], [registered]), registered);
  assert.equal(matchDevice(after, [before, after], [registered]), undefined);
  const other = usb("COM2", "other-device");
  assert.equal(matchDevice(other, [other], [registered]), undefined);
});

test("keeps both USB identities when the registered board is verified by its MAC", () => {
  const uart = usb("COM2", "uart");
  const native = usb("COM7", "native");
  const device = { uid: "one", usbKey: "0x303A:0X1001:uart", lastPort: "COM2" };
  const updated = updateVerifiedDevice(device, native, [uart, native], [device]);
  assert.equal(updated.lastPort, "COM7");
  assert.deepEqual(updated.usbAliases, [usbKey(native)]);
  assert.equal(matchDevice(native, [native], [updated]), updated);
  assert.equal(matchDevice(uart, [uart], [updated]), updated);
  const other = { uid: "other", usbKey: usbKey(native), lastPort: "COM7" };
  assert.throws(() => updateVerifiedDevice(device, native, [native], [device, other]));
});

test("suggests the only port with a USB serial number and leaves ties open", () => {
  assert.equal(preferredNewPort([usb("COM2", ""), usb("COM3", "stable")])?.address, "COM3");
  assert.equal(preferredNewPort([usb("COM2", "one"), usb("COM3", "two")]), undefined);
  assert.equal(preferredNewPort([usb("COM2", ""), usb("COM3", "")]), undefined);
});

test("retains an unchanged USB port and offers all new USB interfaces", () => {
  const existing = usb("COM2", "existing");
  const result = reconcilePorts([existing], [
    { ...existing }, usb("COM4", "hub-uart"), usb("COM5", "hub-jtag"),
    { address: "COM7", protocol_label: "Serial", properties: {} },
  ]);
  assert.deepEqual([...result.retained], ["COM2"]);
  assert.deepEqual(result.added, ["COM4", "COM5"]);
});

test("drops disconnected ports and treats a new device on the same COM as new", () => {
  const result = reconcilePorts(
    [usb("COM2", "removed"), usb("COM3", "old")],
    [usb("COM3", "replacement")],
  );
  assert.deepEqual([...result.retained], []);
  assert.deepEqual(result.added, ["COM3"]);
});

test("recognizes an ESP on its built-in USB port by the base MAC, without a saved USB identity", () => {
  const port = { address: "COM20", protocol_label: "Serial Port (USB)", properties: { vid: "0x303A", pid: "0x1001", serialNumber: "1C:DB:D4:00:00:01" } };
  const hans = { uid: "hans", usbKey: "", baseMac: "1c:db:d4:00:00:01" };
  const other = { uid: "other", usbKey: "", baseMac: "1C:DB:D4:00:00:02" };
  assert.equal(matchDevice(port, [port], [hans, other]), hans);
  // Other vendors may use any text as serial number, so it is not read as a MAC.
  const foreign = { ...port, properties: { ...port.properties, vid: "0x10C4" } };
  assert.equal(matchDevice(foreign, [foreign], [hans]), undefined);
  assert.equal(matchDevice({ ...port, properties: { ...port.properties, serialNumber: "" } }, [port], [hans]), undefined);
});

test("finds a registered device by its MAC in any address field, however it is written", () => {
  const hans = { uid: "hans", baseMac: "", stationMac: "1C:DB:D4:00:00:01" };
  const other = { uid: "other", baseMac: "1C:DB:D4:00:00:02", stationMac: "" };
  assert.deepEqual(devicesWithMac("1c-db-d4-00-00-01", [hans, other]), [hans]);
  assert.deepEqual(devicesWithMac("1CDBD4000002", [hans, other]), [other]);
  assert.deepEqual(devicesWithMac("", [hans, other, { uid: "empty", baseMac: "" }]), []);
  assert.deepEqual(devicesWithMac("1C:DB:D4:00:00:09", [hans, other]), []);
});

test("the MAC decides before a saved USB identity after a port change", () => {
  const port = { address: "COM9", protocol_label: "Serial Port (USB)", properties: { vid: "0x303A", pid: "0x1001", serialNumber: "1C:DB:D4:00:00:01" } };
  const hans = { uid: "hans", usbKey: "", stationMac: "1C:DB:D4:00:00:01" };
  const stale = { uid: "stale", usbKey: usbKey(port), baseMac: "1C:DB:D4:00:00:02" };
  assert.equal(matchDevice(port, [port], [hans, stale]), hans);
  // Two entries with the same MAC stay undecided instead of guessing.
  assert.equal(matchDevice(port, [port], [hans, { ...hans, uid: "twin" }]), undefined);
});

test("prefers the ESP chip's own USB port over the converter of the same board", () => {
  const chip = usb("COM7", "1C:DB:D4:00:00:01");
  const bridge = { address: "COM8", protocol_label: "Serial", properties: { vid: "0x1A86", pid: "0x55D3", serialNumber: "5A4B012345" } };
  const unknown = { address: "COM9", protocol_label: "Serial", properties: { vid: "0x2341", pid: "0x0043", serialNumber: "x" } };
  assert.equal(portKind(chip), "chip");
  assert.equal(portKind(bridge), "bridge");
  assert.equal(portKind(unknown), "");
  assert.equal(preferredNewPort([bridge, chip]), chip);
  assert.equal(chipPort([bridge, chip]), chip);
  // Two chips or an unrelated third device: nothing is guessed.
  assert.equal(chipPort([chip, usb("COM10", "1C:DB:D4:00:00:02")]), undefined);
  assert.equal(preferredNewPort([bridge, chip, unknown]), undefined);
});
