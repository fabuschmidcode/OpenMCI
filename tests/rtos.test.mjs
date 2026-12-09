// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { checkGenerator, configCode, emptyGenerator, readGenerator } from "../src/generator.ts";
import { generate } from "../src/generated.ts";
import { applyHooks } from "../src/hooks.ts";
import { addTask, blockFile, blockStub, checkFlow, doubleNames, flowCode, readFlow, removeTask, renameInCode, renameTask, rtosStart, wholeSketch } from "../src/rtos.ts";

const xiao = { board: "xiao-esp32s3", fqbn: "esp32:esp32:XIAO_ESP32S3", pins: {} };
const task = (name, changes) => ({ name, kind: "cyclic", period: 100, priority: 1, stack: 4096, core: -1, watchdog: false, autostart: false, ...changes });
const gen = changes => ({ ...emptyGenerator, ...changes });
const tasks = [task("messen"), task("alarm", { kind: "event" }), task("wlan", { kind: "once" })];
const resources = [{ name: "taster", kind: "semaphore", length: 1, type: "int" }];
const errors = (flow, changes) => checkFlow(gen({ tasks, resources, flow, ...changes }), true).errors;
const warnings = (flow, changes) => checkFlow(gen({ tasks, resources, flow, ...changes }), true).warnings;

test("without a flow the generated code stays as it was", () => {
  const old = gen({ tasks: [task("messen", { autostart: true }), task("alarm", { kind: "event", autostart: true }), task("wlan", { kind: "once", autostart: true })] });
  const code = configCode(old, xiao.fqbn);
  for (const name of ["messen", "alarm", "wlan"]) assert.ok(code.includes(`  ok = ${name}_start() && ok;`));
  assert.ok(!/flow|_paused/.test(code));
  assert.equal(configCode({ ...old, rtos: true }, xiao.fqbn), code, "the view alone changes nothing");
  assert.deepEqual(generate(old, xiao, []).hooks, [{ file: "core_studio_config.h", call: "core_studio::begin();" }]);
});

test("a saved flow is read and nonsense is left out", () => {
  const flow = [{ kind: "start", tasks: ["messen"] }, { kind: "wait", ms: 500 }, { kind: "signal", name: "taster" }, { kind: "repeat" }];
  assert.deepEqual(readFlow(JSON.parse(JSON.stringify(flow))), flow);
  assert.deepEqual(readFlow([null, 3, { kind: "rm -rf" }, { kind: "start", tasks: "x" }]), [{ kind: "start", tasks: [] }]);
  assert.deepEqual(readFlow("x"), []);
  assert.deepEqual(readGenerator(undefined), emptyGenerator);
});

test("every step becomes code in its order", () => {
  const flow = [
    { kind: "start", tasks: ["wlan"] }, { kind: "finished", tasks: ["wlan"] }, { kind: "repeat" },
    { kind: "start", tasks: ["messen", "alarm"] }, { kind: "wait", ms: 2000 }, { kind: "signal", name: "taster" },
    { kind: "trigger", tasks: ["alarm"] }, { kind: "stop", tasks: ["messen"] },
  ];
  assert.deepEqual(errors(flow), []);
  const code = flowCode(flow).join("\n");
  const order = ["  wlan_start();", "  while (wlan_task) vTaskDelay", "  for (;;) {", "    messen_paused = false;", "    messen_start();", "    alarm_start();",
    "    vTaskDelay(pdMS_TO_TICKS(2000));", "    taster_take();", "    alarm_trigger();", "    messen_paused = true;", "    vTaskDelay(1);", "  }"];
  let at = -1;
  for (const line of order) {
    const found = code.indexOf(line, at + 1);
    assert.ok(found > at, line);
    at = found;
  }
  assert.ok(!code.includes("vTaskDelete"), "a flow that repeats never ends");
  assert.ok(flowCode([{ kind: "start", tasks: ["messen"] }]).join("\n").includes("vTaskDelete(nullptr);"));
  assert.deepEqual(flowCode([]), []);
});

test("the flow starts its tasks, the others still start by themselves", () => {
  const generator = gen({ tasks: [task("messen", { autostart: true }), task("anzeige", { autostart: true })], flow: [{ kind: "start", tasks: ["messen"] }] });
  const result = generate(generator, xiao, []);
  assert.deepEqual(result.errors, []);
  const code = result.files["core_studio_config.h"];
  assert.ok(code.includes("ok = anzeige_start() && ok;") && !code.includes("ok = messen_start()"));
  const sketch = applyHooks("void setup() {\n}\n\nvoid loop() {\n  vTaskDelete(nullptr);\n}\n", result.hooks);
  assert.equal(sketch.split("#include").length, 2, "the header is included once");
  assert.ok(sketch.indexOf("core_studio::begin_flow();") > sketch.indexOf("void loop()") && sketch.indexOf("begin_flow") < sketch.indexOf("vTaskDelete"));
  assert.equal(applyHooks(sketch, result.hooks), sketch);
});

test("a task triggers another one after every run and can be halted", () => {
  const generator = gen({ tasks: [task("messen", { next: "alarm" }), task("alarm", { kind: "event" })], flow: [{ kind: "start", tasks: ["messen", "alarm"] }, { kind: "wait", ms: 5 }, { kind: "stop", tasks: ["messen"] }] });
  const code = configCode(generator, xiao.fqbn);
  assert.ok(code.includes("    if (!messen_paused) {\n      messen();\n      alarm_trigger();\n    }"));
  assert.ok(code.indexOf("inline void alarm_trigger();") < code.indexOf("messen_run"), "declared before its first use");
  assert.ok(!code.includes("alarm_paused"));
});

test("steps that cannot work are reported", () => {
  assert.match(errors([{ kind: "start", tasks: [] }])[0], /Schritt 1: Wähle einen Task/);
  assert.match(errors([{ kind: "start", tasks: ["weg"] }])[0], /«weg» gibt es nicht/);
  assert.match(errors([{ kind: "trigger", tasks: ["messen"] }])[0], /nur Ereignis-Tasks/);
  assert.match(errors([{ kind: "finished", tasks: ["messen"] }])[0], /nur einmalige Tasks/);
  assert.match(errors([{ kind: "stop", tasks: ["wlan"] }])[0], /nicht anhalten/);
  for (const ms of [0, 1.5, NaN, 3600001]) assert.match(errors([{ kind: "wait", ms }])[0], /Wartezeit/);
  assert.match(errors([{ kind: "signal", name: "messen" }])[0], /Semaphor/);
  assert.match(errors([{ kind: "repeat" }])[0], /fehlt ein Schritt/);
  assert.match(errors([{ kind: "repeat" }, { kind: "wait", ms: 5 }, { kind: "repeat" }])[0], /nur einmal/);
  assert.match(errors([], { tasks: [task("messen", { next: "wlan" }), tasks[2]] })[0], /Ereignis-Task/);
  assert.match(checkGenerator(gen({ flow: [{ kind: "wait", ms: 5 }] }), {}, "uno", "arduino:avr:uno").errors[0], /nur auf ESP32/);
});

test("doubtful flows get a warning", () => {
  assert.match(warnings([{ kind: "repeat" }, { kind: "trigger", tasks: ["alarm"] }])[0], /ununterbrochen/);
  assert.deepEqual(warnings([{ kind: "repeat" }, { kind: "wait", ms: 5 }]), []);
  assert.match(warnings([], { rtos: true, tasks: [task("messen")] })[0], /startet nicht von selbst/);
  assert.match(warnings([], { tasks: [task("alarm", { kind: "event", next: "ton" }), task("ton", { kind: "event", next: "alarm" })] })[0], /immer wieder selbst/);
  assert.match(errors([], { rtos: true, tasks: [task("Led"), task("led")] })[0], /Gross- und Kleinschreibung/);
});

test("adding, renaming and removing a task keeps the flow in step", () => {
  let generator = addTask(gen({ flow: [{ kind: "wait", ms: 5 }] }), task("messen"));
  assert.deepEqual(generator.flow, [{ kind: "start", tasks: ["messen"] }, { kind: "wait", ms: 5 }]);
  generator = addTask(generator, task("alarm", { kind: "event" }));
  generator.tasks[0].next = "alarm";
  generator = renameTask(generator, "alarm", "warnung");
  assert.deepEqual(generator.flow[0].tasks, ["messen", "warnung"]);
  assert.deepEqual(generator.tasks.map(entry => [entry.name, entry.next]), [["messen", "warnung"], ["warnung", undefined]]);
  generator = removeTask(generator, "warnung");
  assert.ok(!("next" in generator.tasks[0]));
  generator = removeTask(generator, "messen");
  assert.deepEqual([generator.tasks, generator.flow], [[], [{ kind: "wait", ms: 5 }]]);
});

test("renaming changes the function of the task but no other word", () => {
  const text = `${blockStub(task("alarm", { kind: "event" }))}int alarmzahl; // alarm\ncore_studio::alarm_trigger(); core_studio::alarm_trigger_isr(); core_studio::alarmanlage_start();\n`;
  const next = renameInCode(text, "alarm", "ton");
  assert.ok(next.includes("void ton() {") && next.includes("// Task «ton»") && next.includes("core_studio::ton_trigger(); core_studio::ton_trigger_isr();"));
  assert.ok(next.includes("int alarmzahl; // alarm") && next.includes("core_studio::alarmanlage_start();"));
});

test("the same variable in two blocks is noticed", () => {
  const found = doubleNames([{ name: "Sender.ino", text: "int oft;\n" }, { name: "task_a.ino", text: "int zahl = 1;\nvoid a() { int lokal; }\n" }, { name: "task_b.ino", text: "static float zahl[3];\nvoid b() { int lokal; }\n" }]);
  assert.equal(found.length, 1);
  assert.match(found[0], /«zahl» gibt es in task_a.ino und task_b.ino/);
});

test("a new FreeRTOS sketch is valid and becomes one text", () => {
  const start = rtosStart();
  const generator = readGenerator(start.generator);
  const result = generate(generator, xiao, []);
  assert.deepEqual([result.errors, result.warnings], [[], []]);
  const main = applyHooks(start.source, result.hooks);
  const blocks = Object.entries(start.blocks).map(([name, text]) => ({ name, text }));
  assert.equal(blocks[0].name, blockFile("beispiel"));
  const whole = wholeSketch(main.replaceAll("\n", "\r\n"), result.files, blocks);
  assert.ok(!/#include "core_studio|#pragma once|\r/.test(whole));
  assert.ok(whole.indexOf("namespace core_studio") < whole.indexOf("void setup()") && whole.indexOf("void loop()") < whole.indexOf("task_beispiel.ino"));
  const two = wholeSketch('#include "eigenes.h"\n', {}, [{ name: "task_b.ino", text: "B" }, { name: "task_a.ino", text: "A" }]);
  assert.ok(two.startsWith('#include "eigenes.h"') && two.indexOf("A") < two.indexOf("B"));
});
