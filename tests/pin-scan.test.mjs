// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { layoutFor } from "../src/board-pins.ts";
import { boardNames, foundAssignment, scanPins } from "../src/pin-scan.ts";

const sketch = `#define POTI 5
const int LED_PIN = LED_BUILTIN;
const int TASTER_PIN = 0;
int summer = D2;
void IRAM_ATTR klick() {}
void setup() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);
  pinMode(TASTER_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(TASTER_PIN), klick, FALLING);
  // pinMode(9, OUTPUT);
  pinMode(summer, OUTPUT);
  ledcAttach(summer, 2000, 8);
  pinMode(GPIO_NUM_4, INPUT);
  display.pinMode(7, OUTPUT);
  pinMode(unbekannt, OUTPUT);
}
void loop() {
  int wert = analogRead(POTI);
  if (digitalRead(2 + 4)) digitalWrite(8, HIGH);
}
`;
const layout = layoutFor("xiao-esp32s3");
const found = scanPins([{ path: "a.ino", text: sketch }], boardNames("xiao-esp32s3", layout));

test("pins are read from the code with their mode and name", () => {
  assert.deepEqual(found.map(({ gpio, mode, name, line }) => [gpio, mode, name, line]), [
    [0, "pullup", "TASTER_PIN", 9], [3, "pwm", "summer", 12], [4, "input", "GPIO_NUM_4", 14], [5, "analog", "POTI", 19],
    [6, "input", "", 20], [8, "output", "", 20], [21, "output", "LED_PIN", 7]]);
  assert.deepEqual(scanPins([{ path: "a.ino", text: "void setup() { Serial.begin(9600); }" }]), []);
  assert.deepEqual(scanPins([{ path: "a.ino", text: "void setup() { pinMode(LED_BUILTIN, OUTPUT" }]), []);
});

test("constants of another file count, and only pins of the board become an assignment", () => {
  const two = scanPins([{ path: "a.ino", text: "void setup() { pinMode(RELAIS, OUTPUT); }" }, { path: "pins.h", text: "constexpr uint8_t RELAIS = 2 + 5;" }]);
  assert.deepEqual(two.map(pin => [pin.gpio, pin.name, pin.path]), [[7, "RELAIS", "a.ino"]]);
  assert.deepEqual(Object.keys(foundAssignment(found, layout)), ["3", "4", "5", "6", "8"]);
  assert.deepEqual(foundAssignment(found, layout)[3], { mode: "pwm", name: "summer" });
  assert.deepEqual(foundAssignment(found, undefined), {});
});
