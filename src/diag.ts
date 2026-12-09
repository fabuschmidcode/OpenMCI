// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// The optional diagnosis inside the normal firmware: reports pins, tasks and cycle times over
// Serial and lets the live view force digital pins for a limited time. Speaks the same lines
// as the temporary test program, so the live view needs no second protocol.
import type { Pins } from "./board-pins.ts";
import { generatedMark } from "./generator.ts";

/** Kinds as in live-test.ino: d input, u input with pull-up, a analog, D digital output. */
const kinds: Partial<Record<string, string>> = { input: "d", pullup: "u", analog: "a", output: "D" };

/** Content of `core_studio_diag.h`. `cycles` says that core_studio_config.h measures cyclic tasks. */
export function diagCode(pins: Pins, cycles: boolean): string {
  const rows = Object.entries(pins).flatMap(([gpio, pin]) => kinds[pin.mode] ? [`  {${gpio}, '${kinds[pin.mode]}', LOW, -1},`] : []);
  return `${generatedMark}
// Diagnose im normalen Programm: meldet Pins, Tasks und Zykluszeiten über Serial.
// Sie liest Befehle von Serial mit. Liest dein Programm selbst von Serial, schalte sie aus.
#pragma once
#include <Arduino.h>
#include <esp_timer.h>
#include <cstdio>
#include <cstring>
${cycles ? `#include "core_studio_config.h"\n` : ""}
extern "C" {
void __digitalWrite(uint8_t pin, uint8_t val);
int __digitalRead(uint8_t pin);
}

namespace core_studio_diag {
// wanted: was das Programm zuletzt schreiben wollte. forced: -1 oder der erzwungene Wert.
struct Pin { uint8_t gpio; char kind; volatile int wanted; volatile int forced; };
inline Pin pins[] = {
${[...rows, "  {255, '-', LOW, -1},"].join("\n")}
};
constexpr unsigned long leaseMs = 1500;      // OpenMCI muss sich so oft melden.
constexpr unsigned long maxForceMs = 60000;  // Danach gilt wieder das Programm.
inline volatile bool armed = false;
inline unsigned long lastKeep = 0;
inline unsigned long armedSince = 0;

inline Pin *find(uint8_t gpio) {
  for (auto &pin : pins) if (pin.gpio == gpio && pin.kind != '-') return &pin;
  return nullptr;
}

inline void release() {
  armed = false;
  for (auto &pin : pins) {
    if (pin.forced < 0) continue;
    pin.forced = -1;
    if (pin.kind == 'D') __digitalWrite(pin.gpio, pin.wanted);
  }
}

inline void apply(const char *line) {
  const unsigned long now = millis();
  if (strcmp(line, "CS_ARM") == 0) {
    if (!armed) armedSince = now;
    armed = true;
    lastKeep = now;
  } else if (strcmp(line, "CS_KEEP") == 0) {
    lastKeep = now;
  } else if (strcmp(line, "CS_RELEASE") == 0) {
    release();
  } else if (armed) {
    unsigned int gpio, value;
    char extra;
    if (sscanf(line, "CS_SET,%2u,%1u%c", &gpio, &value, &extra) != 2 || value > 1) return;
    Pin *pin = find(gpio);
    if (!pin || pin->kind == 'a') return;
    pin->forced = value;
    if (pin->kind == 'D') __digitalWrite(gpio, value);
  }
}

inline void report(const char *line) {
  const size_t length = strlen(line);
  if (Serial.availableForWrite() >= static_cast<int>(length)) Serial.write(reinterpret_cast<const uint8_t *>(line), length);
}

inline void reportPins() {
  report(armed ? "CS_ARMED,1\\n" : "CS_ARMED,0\\n");
  char line[48];
  for (const auto &pin : pins) {
    if (pin.kind == '-') continue;
    const int value = pin.kind == 'a' ? analogRead(pin.gpio) : pin.forced >= 0 ? pin.forced : __digitalRead(pin.gpio);
    snprintf(line, sizeof(line), "%s,%u,%c,%d\\n", pin.kind == 'D' ? "CS_OUT" : "CS_PIN", static_cast<unsigned>(pin.gpio), pin.kind, value);
    report(line);
  }
}

// CS_TASK,Name,Zustand,Priorität,Kern,freier Stack,Last in Promille eines Kerns
inline void reportTasks() {
  static TaskStatus_t before[24];
  static TaskStatus_t tasks[24];
  static UBaseType_t known = 0;
  static uint32_t lastTotal = 0;
  uint32_t total = 0;
  const UBaseType_t count = uxTaskGetSystemState(tasks, 24, &total);
  const uint32_t elapsed = total - lastTotal;
  char line[96];
  for (UBaseType_t index = 0; index < count; ++index) {
    const auto &task = tasks[index];
    long load = -1;
    for (UBaseType_t old = 0; old < known; ++old) {
      if (before[old].xTaskNumber == task.xTaskNumber && elapsed) {
        load = static_cast<long>(static_cast<uint64_t>(static_cast<uint32_t>(task.ulRunTimeCounter - before[old].ulRunTimeCounter)) * 1000 / elapsed);
      }
    }
    const int core = task.xCoreID == tskNO_AFFINITY ? -1 : static_cast<int>(task.xCoreID);
    snprintf(line, sizeof(line), "CS_TASK,%s,%d,%u,%d,%u,%ld\\n", task.pcTaskName, static_cast<int>(task.eCurrentState),
             static_cast<unsigned>(task.uxCurrentPriority), core, static_cast<unsigned>(task.usStackHighWaterMark), load);
    report(line);
  }
  memcpy(before, tasks, sizeof(before));
  known = count;
  lastTotal = total;
${cycles ? `  // CS_CYCLE,Name,Sollzyklus,gemessener Zyklus,Laufzeit in Mikrosekunden
  for (const auto &cycle : core_studio::cycles) {
    snprintf(line, sizeof(line), "CS_CYCLE,%s,%lu,%lu,%lu\\n", cycle.name, static_cast<unsigned long>(cycle.wanted),
             static_cast<unsigned long>(cycle.cycle), static_cast<unsigned long>(cycle.run));
    report(line);
  }
` : ""}}

inline void run(void *) {
  char command[48];
  size_t length = 0;
  bool discard = false;
  unsigned long lastPins = 0, lastTasks = 0;
  for (;;) {
    const unsigned long now = millis();
    if (armed && (now - lastKeep >= leaseMs || now - armedSince >= maxForceMs)) release();
    for (int count = 0; count < 128 && Serial.available(); ++count) {
      const int byte = Serial.read();
      if (byte == '\\n') {
        command[length] = '\\0';
        if (!discard) apply(command);
        length = 0;
        discard = false;
      } else if (byte == '\\r') {
        continue;
      } else if (byte < 32 || byte > 126 || length >= sizeof(command) - 1) {
        discard = true;
      } else if (!discard) {
        command[length++] = static_cast<char>(byte);
      }
    }
    if (now - lastPins >= 200) { lastPins = now; reportPins(); }
    if (now - lastTasks >= 1000) { lastTasks = now; reportTasks(); }
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

inline bool begin() {
  static bool started = false;
  if (started) return true;
  started = true;
  if (!Serial) Serial.begin(115200);
  return xTaskCreatePinnedToCore(run, "cs_diag", 4096, nullptr, 1, nullptr, tskNO_AFFINITY) == pdPASS;
}
}

// Ersetzt die Arduino-Funktionen; das Boardpaket sieht das ausdrücklich vor (schwache Symbole).
// Nur der Hauptsketch darf diese Datei einbinden.
extern "C" void ARDUINO_ISR_ATTR digitalWrite(uint8_t gpio, uint8_t value) {
  if (auto *pin = core_studio_diag::find(gpio)) {
    pin->wanted = value;
    if (pin->kind == 'D' && pin->forced >= 0) return;
  }
  __digitalWrite(gpio, value);
}

extern "C" int ARDUINO_ISR_ATTR digitalRead(uint8_t gpio) {
  if (auto *pin = core_studio_diag::find(gpio)) {
    if (pin->kind != 'D' && pin->forced >= 0) return pin->forced;
  }
  return __digitalRead(gpio);
}
`;
}
