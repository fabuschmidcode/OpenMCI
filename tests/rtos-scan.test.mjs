// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { changeNumber, isScanned, scanRtos, splitFile, summary } from "../src/rtos-scan.ts";

const sketch = `#include <Arduino.h>
#define STACK (2 * 1024)
const int TAKT = 50;
QueueHandle_t werte;
SemaphoreHandle_t i2c;
static SemaphoreHandle_t taster = xSemaphoreCreateBinary();
TaskHandle_t alarmHandle = NULL;

// Liest den Sensor.
void messen(void *p) {
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    int wert = analogRead(1);
    xSemaphoreTake(i2c, portMAX_DELAY);
    xSemaphoreGive(i2c);
    senden(wert);
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(TAKT));
  }
}

void senden(int wert) { xQueueSend(werte, &wert, 0); }

void anzeige(void *p) {
  int wert;
  while (true) {
    if (xQueueReceive(werte, &wert, portMAX_DELAY) == pdTRUE) Serial.println(wert);
  }
}
void blink(void *p) { while (1) { digitalWrite(2, 1); vTaskDelay(500 / portTICK_PERIOD_MS); } }
void alarm(void *p) { for (;;) { ulTaskNotifyTake(pdTRUE, portMAX_DELAY); } }
void wlan(void *p) { WiFi.begin(); vTaskDelete(NULL); }
void IRAM_ATTR isr() { vTaskNotifyGiveFromISR(alarmHandle, NULL); }

void sensoren() {
  // xTaskCreate(alt, "alt", 1, NULL, 1, NULL);
  xTaskCreatePinnedToCore(messen, "Messen" /* Name */, STACK, NULL, tskIDLE_PRIORITY + 2, NULL, 1);
}
void setup() {
  delay(100);
  werte = xQueueCreate(10, sizeof(int));
  if ((i2c = xSemaphoreCreateMutex()) == NULL) return;
  sensoren();
  xTaskCreate(&anzeige, "Anzeige", 4096, NULL, 1, NULL);
  delay(2000);
  if (xTaskCreate(alarm, "Alarm", 3000, NULL, 5, &alarmHandle) != pdPASS) Serial.println("x");
  for (int i = 0; i < 3; i++) xTaskCreate(blink, "Blink", 1024, (void *)i, 1, NULL);
}
void loop() {
  static bool da = false;
  if (!da) { da = true; xTaskCreate(wlan, "WLAN", 4096, NULL, 1, NULL); }
}
`;
const path = "a.ino";
const found = scanRtos([{ path, text: sketch }]);
const task = id => found.tasks.find(entry => entry.id === id);

test("tasks are found with their settings, comments are not taken for code", () => {
  assert.deepEqual(found.tasks.map(entry => [entry.id, entry.fn, entry.kind, entry.period?.value, entry.stack.value, entry.priority.value, entry.core?.value]), [
    ["Messen", "messen", "cyclic", 50, 2048, 2, 1], ["Anzeige", "anzeige", "event", undefined, 4096, 1, undefined],
    ["Alarm", "alarm", "event", undefined, 3000, 5, undefined], ["Blink", "blink", "cyclic", 500, 1024, 1, undefined], ["WLAN", "wlan", "once", undefined, 4096, 1, undefined],
  ]);
  assert.equal(task("Blink").many, true);
  assert.equal(task("Alarm").many, false);
  assert.deepEqual([task("Messen").stack.editable, task("Alarm").stack.editable, task("Messen").period.editable, task("Blink").period.editable], [false, true, false, true]);
  assert.deepEqual(found.warnings, []);
});

test("queues and semaphores know who uses them, also through helper functions", () => {
  assert.deepEqual(found.resources.map(entry => [entry.name, entry.kind, entry.detail, entry.gives, entry.takes]), [
    ["taster", "semaphore", "", [], []], ["werte", "queue", "10 Plätze · int", ["Messen"], ["Anzeige"]], ["i2c", "mutex", "", ["Messen"], ["Messen"]],
  ]);
  assert.deepEqual(found.wakes, [{ from: "isr()", to: "Alarm" }]);
  assert.equal(summary(found), "5 Tasks, 1 Queue, 1 Semaphor, 1 Mutex");
});

test("the order after switching on is read from setup()", () => {
  assert.deepEqual(found.flow.map(({ kind, tasks, text }) => [kind, tasks ?? text]), [["start", ["Messen", "Anzeige"]], ["wait", "2000 ms"], ["start", ["Alarm", "Blink"]]]);
  assert.deepEqual([found.entry, found.loop, task("WLAN").by], ["setup()", true, "loop"]);
});

test("the pieces of a file are the file again, each task in one of its own", () => {
  for (const text of [sketch, sketch.replaceAll("\n", "\r\n"), "\uFEFF" + sketch]) {
    const pieces = splitFile(path, text, scanRtos([{ path, text }]));
    assert.equal(pieces.map(piece => piece.text).join(""), text);
    assert.deepEqual(pieces.flatMap(piece => piece.fn ?? []), ["messen", "anzeige", "blink", "alarm", "wlan"]);
    assert.ok(pieces.find(piece => piece.fn === "messen").text.startsWith("// Liest den Sensor."));
  }
});

test("a number is changed where it stands", () => {
  assert.ok(changeNumber(sketch, task("Alarm").stack, "5000").includes('"Alarm", 5000, NULL, 5'));
  assert.ok(changeNumber(sketch, task("Blink").period, "250").includes("vTaskDelay(250 / portTICK_PERIOD_MS)"));
});

test("ESP-IDF, several files, classes, lambdas and static tasks", () => {
  const main = `extern "C" void app_main(void) {
  eg = xEventGroupCreate();
  xTaskCreate(Motor::run, "motor", 4096, this, 3, nullptr);
  xTaskCreate([](void *) { for (;;) { vTaskDelay(10); } }, "kurz", 2048, nullptr, 1, nullptr);
  handle = xTaskCreateStaticPinnedToCore(motorTest, NAME, 2048, NULL, 4, stack, &tcb, tskNO_AFFINITY);
}`;
  const motor = "void Motor::run(void *self) { for (;;) { xEventGroupWaitBits(eg, 1, pdTRUE, pdTRUE, portMAX_DELAY); } }\nvoid other() { xTaskNotifyGive(handle); }\nvoid motorTest(void *) { for (;;) {} }";
  const idf = scanRtos([{ path: "main.cpp", text: main }, { path: "motor.cpp", text: motor }], false);
  assert.deepEqual(idf.tasks.map(entry => [entry.id, entry.kind, entry.period?.value, entry.body.path, entry.core?.value]),
    [["motor", "event", undefined, "motor.cpp", undefined], ["kurz", "cyclic", undefined, "main.cpp", undefined], ["motorTest", "loop", undefined, "motor.cpp", -1]]);
  assert.deepEqual([idf.entry, idf.loop, idf.resources[0].kind, idf.resources[0].takes], ["app_main()", false, "events", ["motor"]]);
  assert.deepEqual(idf.wakes, [{ from: "other()", to: "motorTest" }]);
  assert.equal(idf.warnings.length, 1);
  assert.equal(splitFile("main.cpp", main, idf).length, 1, "a lambda stays where it is");
});

test("mistakes that crash are pointed out", () => {
  const text = 'void a(void *p) { x(); }\nvoid setup() { xTaskCreate(a, "a", 1, NULL, 1, NULL); xTaskCreate(b, "b", 1, NULL, 1, NULL); }';
  assert.deepEqual(scanRtos([{ path, text }]).warnings.map(entry => entry.slice(0, 18)), ["Task «a» endet ohn", "Task «b»: Seine Fu"]);
});

test("no other program is taken for FreeRTOS", () => {
  for (const text of ["", "void setup() {}\nvoid loop() { delay(1); }", "// xTaskCreate(a, b, c, d, e, f);", 'void setup() { Serial.println("xTaskCreate(a)"); }', "xTaskCreate(", "void setup() { xTaskCreate(a"]) {
    assert.deepEqual(scanRtos([{ path, text }]).tasks, []);
  }
  // OpenMCI's own generated headers also create tasks; they are no code of the user.
  assert.deepEqual(["x/core_studio_config.h", "task.ino", "C:\\p\\managed_components\\a\\b.c", "a.txt"].map(isScanned), [false, true, false, false]);
});

test("half-written code never throws and never loses text", () => {
  for (let end = 0; end < sketch.length; end += 7) {
    const text = sketch.slice(0, end);
    assert.equal(splitFile(path, text, scanRtos([{ path, text }])).map(piece => piece.text).join(""), text);
  }
});

test("tasks started through a helper function are found one by one", () => {
  const text = `TaskHandle_t tasterHandle;
QueueHandle_t befehle;
void IRAM_ATTR klick() { vTaskNotifyGiveFromISR(tasterHandle, NULL); }
void ledTask(void *) { int b; for (;;) { xQueueReceive(befehle, &b, pdMS_TO_TICKS(100)); } }
void tasterTask(void *) {
  tasterHandle = xTaskGetCurrentTaskHandle();
  for (;;) { ulTaskNotifyTake(pdTRUE, portMAX_DELAY); xQueueSend(befehle, &NAECHSTES, 0); }
}
void messTask(void *) { for (;;) { vTaskDelay(pdMS_TO_TICKS(2000)); } }
void starte(TaskFunction_t task, const char *name, int prioritaet, int kern) {
  if (xTaskCreatePinnedToCore(task, name, 4096, NULL, prioritaet, NULL, kern) != pdPASS) Serial.println(name);
}
void setup() {
  befehle = xQueueCreate(4, sizeof(int));
  starte(tasterTask, "Taster", 3, 1);
  starte(ledTask, "LED", 2, 1);
  for (int i = 0; i < 2; i++) starte(&messTask, "Messung", 1, 0);
}
void loop() { vTaskDelete(NULL); }
`;
  const found = scanRtos([{ path: "a.ino", text }]);
  assert.deepEqual(found.tasks.map(task => [task.id, task.fn, task.kind, task.priority.value, task.core.value, task.stack.value, task.line, task.many]), [
    ["Taster", "tasterTask", "event", 3, 1, 4096, 15, false], ["LED", "ledTask", "loop", 2, 1, 4096, 16, false], ["Messung", "messTask", "cyclic", 1, 0, 4096, 17, true]]);
  assert.equal(changeNumber(text, found.tasks[0].priority, "5").includes('starte(tasterTask, "Taster", 5, 1)'), true);
  assert.deepEqual(found.flow.map(step => step.tasks), [["Taster", "LED", "Messung"]]);
  assert.deepEqual(found.wakes, [{ from: "klick()", to: "Taster" }]);
  assert.deepEqual(splitFile("a.ino", text, found).flatMap(piece => piece.fn ?? []), ["ledTask", "tasterTask", "messTask"]);
  assert.deepEqual(found.warnings, []);
});
