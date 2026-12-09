// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { layoutFor } from "../src/board-pins.ts";
import { isDiagLine } from "../src/diag-lines.ts";
import { applyReport, assignSignal, busKey, busLabel, busProblem, bytesText, canAdd, newBus, parseBusLine, parseHex, readBuses, releasePin, signalAllowed, signalAt } from "../src/live-bus.ts";

const xiao = layoutFor("xiao-esp32s3");
const devkit = layoutFor("esp32-devkit-v1");
const c3 = layoutFor("esp32c3-supermini");

test("only free pins carry signals, and input-only pins never drive one", () => {
  assert.ok(signalAllowed(xiao, "sda", 5, true));
  assert.ok(!signalAllowed(xiao, "sda", 3, true), "Boot-Pin ist gesperrt");
  assert.ok(signalAllowed(devkit, "rx", 34, false));
  assert.ok(!signalAllowed(devkit, "tx", 34, false));
  assert.ok(!signalAllowed(devkit, "scl", 34, false));
});

test("the board's own RX and TX are only free on native USB", () => {
  for (const gpio of [43, 44]) {
    assert.ok(signalAllowed(xiao, "rx", gpio, true));
    assert.ok(!signalAllowed(xiao, "rx", gpio, false));
  }
  assert.ok(!signalAllowed(c3, "rx", 20, false));
  assert.ok(signalAllowed(c3, "rx", 20, true));
});

test("a chip offers only as many interfaces as it has", () => {
  assert.ok(!canAdd([newBus("uart")], "uart", c3));
  assert.ok(canAdd([newBus("uart")], "i2c", c3));
  assert.ok(canAdd([newBus("uart")], "uart", xiao));
  assert.ok(!canAdd([newBus("uart"), newBus("uart")], "uart", xiao));
});

test("placing a signal moves it and frees the pin of any other", () => {
  let buses = [newBus("uart"), newBus("i2c")];
  buses = assignSignal(buses, { bus: 0, name: "rx" }, 4);
  buses = assignSignal(buses, { bus: 0, name: "rx" }, 5);
  assert.deepEqual(buses[0].pins, { rx: 5 });
  buses = assignSignal(buses, { bus: 1, name: "sda" }, 5);
  assert.deepEqual([buses[0].pins, buses[1].pins], [{}, { sda: 5 }]);
  assert.deepEqual(signalAt(buses, 5), { bus: 1, name: "sda" });
  assert.deepEqual(releasePin(buses, 5)[1].pins, {});
  assert.equal(busLabel([newBus("uart"), newBus("i2c"), newBus("uart")], 2), "UART 2");
});

test("says what is still missing", () => {
  const uart = { ...newBus("uart"), pins: { rx: 4 } };
  assert.equal(busProblem([uart], 0, xiao, true), undefined, "TX ist freiwillig");
  assert.match(busProblem([newBus("i2c")], 0, xiao, true), /SDA, SCL/);
  assert.match(busProblem([{ ...uart, pins: { rx: 44 } }], 0, xiao, false), /GPIO 44/);
  assert.equal(busProblem([{ ...uart, pins: { rx: 44 } }], 0, xiao, true), undefined);
});

test("reads saved interfaces and drops what does not fit the board", () => {
  const saved = [{ kind: "uart", pins: { rx: 5, tx: 3 }, speed: 9600 }, { kind: "i2c", pins: { sda: 5, scl: 6 }, speed: 7 }, { kind: "usb" }, null];
  assert.deepEqual(readBuses(JSON.stringify(saved), xiao), [{ kind: "uart", pins: {}, speed: 9600 }, { kind: "i2c", pins: { sda: 5, scl: 6 }, speed: 100000 }]);
  assert.deepEqual(readBuses("kaputt", xiao), []);
  assert.deepEqual(readBuses(null, xiao), []);
});

test("reads what the test program reports", () => {
  assert.equal(busKey({ kind: "uart", pins: { rx: 44 }, speed: 115200 }), "uart,44.-1,115200");
  assert.deepEqual(parseBusLine("CS_BUS,0,uart,44.-1,115200,ok"), { type: "state", bus: 0, key: "uart,44.-1,115200", state: "ok" });
  assert.deepEqual(parseBusLine("CS_RX,0,a, b%25%0D%0A").bytes, [97, 44, 32, 98, 37, 13, 10]);
  assert.deepEqual(parseBusLine("CS_I2C,1,3C.68").addresses, [0x3c, 0x68]);
  assert.deepEqual(parseBusLine("CS_I2C,1,").addresses, []);
  assert.equal(parseBusLine("CS_I2C,1,!").addresses, undefined);
  assert.deepEqual(parseBusLine("CS_XFER,1,104,0,1AFF"), { type: "reply", bus: 1, address: 104, error: 0, bytes: [0x1a, 0xff] });
  assert.deepEqual(parseBusLine("CS_CAN,2,7DF,0102"), { type: "frame", bus: 2, id: "7DF", bytes: [1, 2] });
  for (const line of ["CS_BUS,0,usb,1,2,ok", "CS_XFER,1,104,0,1A F", "CS_CAN,2,XYZ,", "CS_PIN,1,d,1", "Hallo"]) assert.equal(parseBusLine(line), undefined);
  assert.ok(isDiagLine("CS_RX,0,Hallo") && !isDiagLine("CS_ANDERES"));
});

test("collects data per interface and starts anew when it changes", () => {
  const all = (lines, start = {}) => lines.reduce((buses, line, index) => applyReport(buses, parseBusLine(line), index + 1), start);
  let buses = all(["CS_BUS,0,uart,44.-1,9600,ok", "CS_RX,0,Temp", "CS_RX,0,: 21%0A", "CS_I2C,1,!"]);
  assert.equal(bytesText(buses[0].bytes), "Temp: 21\n");
  assert.equal(buses[1].found, null);
  buses = all(["CS_RX,0," + "x".repeat(5000)], buses);
  assert.equal(buses[0].bytes.length, 4096);
  buses = all(["CS_BUS,0,i2c,5.6,100000,ok"], buses);
  assert.deepEqual(buses[0].bytes, []);
  buses = all(["CS_CAN,2,7DF,01", "CS_CAN,2,7DF,02", "CS_CAN,2,100,"]);
  assert.deepEqual(buses[2].frames.map(({ id, bytes, count }) => [id, bytes, count]), [["7DF", [2], 2], ["100", [], 1]]);
});

test("understands hex the way people write it", () => {
  assert.deepEqual(parseHex("0x6B, 0 ff"), [0x6b, 0, 0xff]);
  assert.deepEqual(parseHex("6B00FF"), [0x6b, 0, 0xff]);
  assert.deepEqual(parseHex(""), []);
  assert.equal(parseHex("12 GG"), undefined);
  assert.equal(bytesText([0, 65, 13, 10]), "·A\n");
});
