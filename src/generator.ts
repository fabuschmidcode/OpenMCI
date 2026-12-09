// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Interfaces, tasks and resources of a sketch, and the header generated from them.
// The generated code lives in its own file; code of the user is never rewritten.
import { layoutFor, type BoardPins, type Pins } from "./board-pins.ts";
import { readParts, type PartEntry } from "./parts.ts";
import { checkFlow, flowCode, haltedByFlow, readFlow, startedByFlow, type Step } from "./rtos.ts";

export type InterfaceKind = "i2c" | "spi" | "uart" | "twai";
export type Interface = { kind: InterfaceKind; name: string; pins: Record<string, number>; speed: number };
export type TaskKind = "cyclic" | "event" | "once";
export type Task = { name: string; kind: TaskKind; period: number; priority: number; stack: number; core: number; watchdog: boolean; autostart: boolean;
  /** Event task to trigger after every run. */
  next?: string };
export type ResourceKind = "mutex" | "semaphore" | "queue";
export type Resource = { name: string; kind: ResourceKind; length: number; type: string };
export type Generator = {
  interfaces: Interface[]; tasks: Task[]; resources: Resource[];
  /** Build the diagnosis into the normal firmware. */
  diagnostics: boolean;
  /** uid of the registered devices this sketch talks to over ESP-NOW. */
  peers: string[];
  /** Sensors, displays and motors from the catalogue (parts.ts). */
  parts: PartEntry[];
  /** The program takes updates over Wi-Fi. */
  ota: boolean;
  /** The editor shows the tasks as blocks; the program does not change by that. */
  rtos: boolean;
  /** Order in which the tasks start once setup() is done. */
  flow: Step[];
};

export const emptyGenerator: Generator = { interfaces: [], tasks: [], resources: [], diagnostics: false, peers: [], parts: [], ota: false, rtos: false, flow: [] };

/** Reads the settings of a project file; anything missing counts as "not configured". */
export function readGenerator(value: unknown): Generator {
  const saved = (value ?? {}) as Partial<Generator>;
  const list = <T>(entries: T[] | undefined) => Array.isArray(entries) ? entries : [];
  return { interfaces: list(saved.interfaces), tasks: list(saved.tasks), resources: list(saved.resources), diagnostics: saved.diagnostics === true, peers: list(saved.peers), parts: readParts(saved.parts), ota: saved.ota === true, rtos: saved.rtos === true, flow: readFlow(saved.flow) };
}

export const isEmpty = (generator: Generator) => !generator.interfaces.length && !generator.tasks.length
  && !generator.resources.length && !generator.diagnostics && !generator.peers.length && !generator.parts.length && !generator.ota && !generator.rtos && !generator.flow.length;

export const interfaceInfo: Record<InterfaceKind, { label: string; pins: string[]; speeds: number[]; speed: number; unit: string }> = {
  i2c: { label: "I2C", pins: ["sda", "scl"], speeds: [100000, 400000, 1000000], speed: 100000, unit: "Hz" },
  spi: { label: "SPI", pins: ["sck", "miso", "mosi", "cs"], speeds: [1000000, 4000000, 10000000, 20000000, 40000000], speed: 4000000, unit: "Hz" },
  uart: { label: "UART", pins: ["rx", "tx"], speeds: [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600], speed: 115200, unit: "Baud" },
  twai: { label: "CAN / TWAI", pins: ["rx", "tx"], speeds: [125000, 250000, 500000, 1000000], speed: 500000, unit: "Bit/s" },
};
/** Signals a chip drives itself, so input-only pins cannot carry them. */
export const driven = new Set(["sda", "scl", "sck", "mosi", "cs", "tx"]);

export const queueTypes = ["int", "float", "bool", "uint8_t", "uint16_t", "uint32_t", "int16_t", "int32_t"];
export const taskLabels: Record<TaskKind, string> = { cyclic: "Zyklisch", event: "Auf Ereignis", once: "Einmalig" };
export const resourceLabels: Record<ResourceKind, string> = { mutex: "Mutex", semaphore: "Semaphor", queue: "Queue" };

type Chip = { cores: number; limits: Record<InterfaceKind, number> };
const limits = (i2c: number, spi: number, uart: number, twai: number) => ({ i2c, spi, uart, twai });
const chips: Record<string, Chip> = {
  "ESP32": { cores: 2, limits: limits(2, 2, 2, 1) },
  "ESP32-S2": { cores: 1, limits: limits(2, 2, 1, 1) },
  "ESP32-S3": { cores: 2, limits: limits(2, 2, 2, 1) },
  "ESP32-C3": { cores: 1, limits: limits(1, 1, 1, 1) },
  "ESP32-C6": { cores: 1, limits: limits(1, 1, 1, 1) },
};
export function chipOf(layout: BoardPins | undefined): Chip {
  return chips[layout?.chip ?? ""] ?? chips["ESP32-S3"];
}

/** Only ESP32 boards have FreeRTOS; the others get a simple cyclic scheduler. */
export const hasTasks = (fqbn: string) => fqbn.startsWith("esp32:");

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,14}$/;
const reserved = new Set(("setup loop main begin run int float bool char void long short double auto class struct enum union public private protected " +
  "static const constexpr if else for while do switch case break continue return new delete this true false namespace using template typename " +
  "Serial Serial1 Serial2 Wire Wire1 SPI HIGH LOW INPUT OUTPUT run_flow begin_flow").split(" "));

/** Why a new task, interface or resource cannot have this name. */
export function nameProblem(name: string, taken: string[]): string | undefined {
  if (!identifier.test(name) || reserved.has(name)) return `«${name || "ohne Namen"}»: Nimm 1–15 Buchstaben, Zahlen oder _ und kein C++-Wort.`;
  return taken.some(other => other.toLowerCase() === name.toLowerCase()) ? `«${name}» gibt es schon.` : undefined;
}

export const newTask = (name: string, kind: TaskKind, autostart = true): Task =>
  ({ name, kind, period: 100, priority: 1, stack: 4096, core: -1, watchdog: false, autostart });

export type Check = { errors: string[]; warnings: string[] };

/** Everything that stops the generation, and everything worth knowing. */
export function checkGenerator(generator: Generator, pins: Pins, board: string, fqbn: string): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  const layout = layoutFor(board);
  const chip = chipOf(layout);
  const rtos = hasTasks(fqbn);

  const names = new Set<string>();
  for (const { name } of [...generator.interfaces, ...generator.tasks, ...generator.resources]) {
    const problem = nameProblem(name, []);
    if (problem) errors.push(problem);
    else if (names.has(name)) errors.push(`«${name}» gibt es mehrfach.`);
    names.add(name);
  }

  const used = new Map<number, string>();
  for (const [gpio, pin] of Object.entries(pins)) used.set(Number(gpio), `der Pinbelegung (${pin.name || `GPIO ${gpio}`})`);
  const counts: Partial<Record<InterfaceKind, number>> = {};
  for (const entry of generator.interfaces) {
    const info = interfaceInfo[entry.kind];
    if (!info) { errors.push(`«${entry.name}»: Unbekannte Schnittstelle.`); continue; }
    if (!rtos) { errors.push(`«${entry.name}»: Schnittstellen lassen sich nur für ESP32-Boards konfigurieren.`); continue; }
    counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
    if (counts[entry.kind] === chip.limits[entry.kind] + 1) errors.push(`${info.label}: ${layout?.chip ?? "Dieser Chip"} hat dafür nur ${chip.limits[entry.kind]} Anschluss${chip.limits[entry.kind] === 1 ? "" : "e"}.`);
    if (!info.speeds.includes(entry.speed)) errors.push(`«${entry.name}»: Ungültige Geschwindigkeit.`);
    for (const signal of info.pins) {
      const gpio = entry.pins[signal];
      const what = `«${entry.name}» ${signal.toUpperCase()}`;
      if (!Number.isInteger(gpio) || gpio < 0 || gpio > 56) { errors.push(`${what}: Wähle einen Pin.`); continue; }
      if (layout && entry.kind === "uart" && layout.uart.includes(gpio)) warnings.push(`${what}: GPIO ${gpio} gehört zur seriellen Schnittstelle des Boards. Hat dein Board einen USB-Seriell-Wandler, stört das den Upload.`);
      else if (layout && !layout.editable.includes(gpio)) errors.push(`${what}: GPIO ${gpio} ist auf diesem Board nicht frei${layout.reserved[gpio] ? ` (${layout.reserved[gpio]})` : ""}.`);
      if (layout?.inputOnly.includes(gpio) && driven.has(signal)) errors.push(`${what}: GPIO ${gpio} ist nur ein Eingang.`);
      if (used.has(gpio)) errors.push(`${what}: GPIO ${gpio} wird schon von ${used.get(gpio)} benutzt.`);
      used.set(gpio, what);
      if (layout?.notes[gpio]) warnings.push(`${what}: GPIO ${gpio}. ${layout.notes[gpio]}`);
    }
  }
  if (generator.interfaces.length && rtos && !layout) warnings.push("Für dieses Board sind keine Pin-Daten hinterlegt. Die Pins sind nicht geprüft.");

  for (const task of generator.tasks) {
    const what = `Task «${task.name}»`;
    const inside = (value: number, low: number, high: number) => Number.isInteger(value) && value >= low && value <= high;
    if (task.kind === "cyclic" && !inside(task.period, 1, 3600000)) errors.push(`${what}: Die Zykluszeit muss 1 bis 3 600 000 ms sein.`);
    if (!rtos) {
      if (task.kind !== "cyclic") errors.push(`${what}: Ohne FreeRTOS sind nur zyklische Tasks möglich.`);
      continue;
    }
    if (!inside(task.priority, 0, 24)) errors.push(`${what}: Die Priorität muss 0 bis 24 sein.`);
    if (!inside(task.stack, 1024, 65536)) errors.push(`${what}: Der Stack muss 1024 bis 65 536 Byte gross sein.`);
    if (!inside(task.core, -1, chip.cores - 1)) errors.push(`${what}: Diesen CPU-Kern hat ${layout?.chip ?? "der Chip"} nicht.`);
    if (task.watchdog && task.kind !== "cyclic") errors.push(`${what}: Der Watchdog geht nur bei zyklischen Tasks.`);
    if (task.watchdog && task.period >= 4000) errors.push(`${what}: Mit Watchdog muss die Zykluszeit unter 4000 ms sein.`);
    if (task.priority > 18) warnings.push(`${what}: Prioritäten über 18 können WLAN und Bluetooth stören.`);
    if (task.stack < 2048) warnings.push(`${what}: Unter 2048 Byte Stack stürzt der Task leicht ab.`);
  }
  for (const resource of generator.resources) {
    const what = `${resourceLabels[resource.kind] ?? "Ressource"} «${resource.name}»`;
    if (!rtos) errors.push(`${what}: FreeRTOS gibt es nur auf ESP32-Boards.`);
    if (resource.kind === "queue" && (!Number.isInteger(resource.length) || resource.length < 1 || resource.length > 1024)) errors.push(`${what}: Die Länge muss 1 bis 1024 sein.`);
    if (resource.kind === "queue" && !queueTypes.includes(resource.type)) errors.push(`${what}: Unbekannter Datentyp.`);
  }
  const flow = checkFlow(generator, rtos);
  errors.push(...flow.errors);
  warnings.push(...flow.warnings);
  if (generator.diagnostics && !rtos) errors.push("Die eingebaute Diagnose gibt es nur für ESP32-Boards.");
  if (generator.peers.length && !rtos) errors.push("ESP-NOW gibt es nur auf ESP32-Boards.");
  return { errors, warnings };
}

export const generatedMark = "// Von OpenMCI erzeugt. Änderungen hier gehen verloren, dein Code gehört in den Sketch.";

type Part = { includes?: string[]; code: string[]; begin: string[] };

function interfacePart(entry: Interface, index: number): Part {
  const { name, pins, speed } = entry;
  switch (entry.kind) {
    case "i2c": {
      const bus = index ? "Wire1" : "Wire";
      return { includes: ["<Wire.h>"], code: [`inline TwoWire &${name} = ${bus};`],
        begin: [`ok = ${bus}.begin(${pins.sda}, ${pins.scl}, ${speed}UL) && ok;`] };
    }
    case "spi": return { includes: ["<SPI.h>"], code: [
      index ? `inline SPIClass ${name}(HSPI);` : `inline SPIClass &${name} = SPI;`,
      `constexpr uint8_t ${name}_CS = ${pins.cs};`,
      `inline SPISettings ${name}_settings() { return SPISettings(${speed}UL, MSBFIRST, SPI_MODE0); }`],
      begin: [`pinMode(${pins.cs}, OUTPUT);`, `digitalWrite(${pins.cs}, HIGH);`, `${name}.begin(${pins.sck}, ${pins.miso}, ${pins.mosi}, -1);`] };
    case "uart": return { code: [`inline HardwareSerial &${name} = Serial${index + 1};`],
      begin: [`${name}.begin(${speed}UL, SERIAL_8N1, ${pins.rx}, ${pins.tx});`] };
    case "twai": return { includes: ["<esp_twai.h>", "<esp_twai_onchip.h>"], code: [
      `struct ${name}_Frame { uint32_t id; bool extended; uint8_t length; uint8_t data[8]; };`,
      `inline twai_node_handle_t ${name}_node = nullptr;`,
      `inline QueueHandle_t ${name}_queue = nullptr;`,
      `inline bool ARDUINO_ISR_ATTR ${name}_received(twai_node_handle_t node, const twai_rx_done_event_data_t *, void *) {`,
      `  ${name}_Frame message = {};`,
      "  twai_frame_t frame = {};",
      "  frame.buffer = message.data;",
      "  frame.buffer_len = sizeof(message.data);",
      "  BaseType_t woken = pdFALSE;",
      "  if (twai_node_receive_from_isr(node, &frame) == ESP_OK) {",
      "    message.id = frame.header.id;",
      "    message.extended = frame.header.ide;",
      "    message.length = frame.header.dlc > 8 ? 8 : frame.header.dlc;",
      `    xQueueSendFromISR(${name}_queue, &message, &woken);`,
      "  }",
      "  return woken == pdTRUE;",
      "}",
      "// Sendet eine Nachricht mit bis zu 8 Byte und wartet, bis sie draussen ist.",
      `inline bool ${name}_send(uint32_t id, const uint8_t *data, uint8_t length, uint32_t ms = 100) {`,
      "  static uint8_t buffer[8];",
      "  static twai_frame_t frame;",
      `  if (!${name}_node || length > 8) return false;`,
      "  memcpy(buffer, data, length);",
      "  frame = {};",
      "  frame.header.id = id;",
      "  frame.header.ide = id > 0x7FF;",
      "  frame.header.dlc = length;",
      "  frame.buffer = buffer;",
      "  frame.buffer_len = length;",
      `  return twai_node_transmit(${name}_node, &frame, ms) == ESP_OK && twai_node_transmit_wait_all_done(${name}_node, ms) == ESP_OK;`,
      "}",
      `inline bool ${name}_receive(${name}_Frame &message, uint32_t ms = 0) {`,
      `  return ${name}_queue && xQueueReceive(${name}_queue, &message, pdMS_TO_TICKS(ms)) == pdTRUE;`,
      "}",
      `inline bool ${name}_begin() {`,
      `  ${name}_queue = xQueueCreate(16, sizeof(${name}_Frame));`,
      "  twai_onchip_node_config_t config = {};",
      `  config.io_cfg.tx = static_cast<gpio_num_t>(${pins.tx});`,
      `  config.io_cfg.rx = static_cast<gpio_num_t>(${pins.rx});`,
      "  config.io_cfg.quanta_clk_out = GPIO_NUM_NC;",
      "  config.io_cfg.bus_off_indicator = GPIO_NUM_NC;",
      `  config.bit_timing.bitrate = ${speed};`,
      "  config.fail_retry_cnt = 3;",
      "  config.tx_queue_depth = 5;",
      `  if (!${name}_queue || twai_new_node_onchip(&config, &${name}_node) != ESP_OK) return false;`,
      "  twai_event_callbacks_t callbacks = {};",
      `  callbacks.on_rx_done = ${name}_received;`,
      `  return twai_node_register_event_callbacks(${name}_node, &callbacks, nullptr) == ESP_OK && twai_node_enable(${name}_node) == ESP_OK;`,
      "}"],
      begin: [`ok = ${name}_begin() && ok;`] };
  }
}

function resourcePart({ kind, name, length, type }: Resource): Part {
  const ticks = "ms == portMAX_DELAY ? portMAX_DELAY : pdMS_TO_TICKS(ms)";
  if (kind === "queue") return { code: [
    `inline QueueHandle_t ${name} = nullptr;`,
    `inline bool ${name}_send(const ${type} &value, uint32_t ms = 0) { return xQueueSend(${name}, &value, ${ticks}) == pdTRUE; }`,
    `inline bool ${name}_receive(${type} &value, uint32_t ms = portMAX_DELAY) { return xQueueReceive(${name}, &value, ${ticks}) == pdTRUE; }`],
    begin: [`${name} = xQueueCreate(${length}, sizeof(${type}));`, `ok = ${name} != nullptr && ok;`] };
  return { code: [
    `inline SemaphoreHandle_t ${name} = nullptr;`,
    `inline bool ${name}_take(uint32_t ms = portMAX_DELAY) { return xSemaphoreTake(${name}, ${ticks}) == pdTRUE; }`,
    `inline void ${name}_give() { xSemaphoreGive(${name}); }`],
    begin: [`${name} = ${kind === "mutex" ? "xSemaphoreCreateMutex()" : "xSemaphoreCreateBinary()"};`, `ok = ${name} != nullptr && ok;`] };
}

/** `halts`: the flow can halt this task. `starts`: the flow starts it, so it does not start by itself. */
function taskPart(task: Task, cycle: number, halts: boolean, starts: boolean): Part {
  const { name } = task;
  const work = [`${name}();`, ...(task.next ? [`${task.next}_trigger();`] : [])];
  const calls = (indent: string) => (halts ? [`if (!${name}_paused) {`, ...work.map(line => `  ${line}`), "}"] : work).map(line => indent + line);
  const body = task.kind === "cyclic" ? [
    ...(task.watchdog ? ["  esp_task_wdt_add(nullptr);"] : []),
    "  TickType_t wake = xTaskGetTickCount();",
    "  int64_t before = esp_timer_get_time();",
    "  for (;;) {",
    "    const int64_t start = esp_timer_get_time();",
    ...calls("    "),
    `    cycles[${cycle}].run = static_cast<uint32_t>(esp_timer_get_time() - start);`,
    `    cycles[${cycle}].cycle = static_cast<uint32_t>(start - before);`,
    "    before = start;",
    ...(task.watchdog ? ["    esp_task_wdt_reset();"] : []),
    `    xTaskDelayUntil(&wake, pdMS_TO_TICKS(${task.period}));`,
    "  }",
  ] : task.kind === "event" ? [
    "  for (;;) {",
    "    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);",
    ...calls("    "),
    "  }",
  ] : [...calls("  "), `  ${name}_task = nullptr;`, "  vTaskDelete(nullptr);"];
  return {
    includes: task.watchdog ? ["<esp_task_wdt.h>"] : [],
    code: [
      `inline TaskHandle_t ${name}_task = nullptr;`,
      ...(halts ? [`inline volatile bool ${name}_paused = false;`] : []),
      `inline void ${name}_run(void *) {`, ...body, "}",
      `inline bool ${name}_start() {`,
      `  return ${name}_task || xTaskCreatePinnedToCore(${name}_run, "${name}", ${task.stack}, nullptr, ${task.priority}, &${name}_task, ${task.core < 0 ? "tskNO_AFFINITY" : task.core}) == pdPASS;`,
      "}",
      ...(task.kind === "event" ? [
        `inline void ${name}_trigger() { if (${name}_task) xTaskNotifyGive(${name}_task); }`,
        `inline void ARDUINO_ISR_ATTR ${name}_trigger_isr() {`,
        "  BaseType_t woken = pdFALSE;",
        `  if (${name}_task) vTaskNotifyGiveFromISR(${name}_task, &woken);`,
        "  portYIELD_FROM_ISR(woken);",
        "}"] : []),
    ],
    begin: task.autostart && !starts ? [`ok = ${name}_start() && ok;`] : [],
  };
}

/** Content of `core_studio_config.h`; empty when nothing is configured. Check for errors first. */
export function configCode(generator: Generator, fqbn: string): string {
  const { interfaces, tasks, resources, flow } = generator;
  if (!interfaces.length && !tasks.length && !resources.length) return "";
  const declare = tasks.length ? ["// Diese Funktionen schreibst du selbst:", ...tasks.map(task => `void ${task.name}();`), ""] : [];
  if (!hasTasks(fqbn)) return [generatedMark, "#pragma once", "#include <Arduino.h>", "", ...declare,
    "namespace core_studio {",
    "// Ruft jede Funktion in ihrem Takt auf. Gehört in loop(), darum dort kein delay() verwenden.",
    "inline void run() {",
    "  const unsigned long now = millis();",
    ...tasks.flatMap(task => [
      `  static unsigned long last_${task.name} = now;`,
      `  if (now - last_${task.name} >= ${task.period}UL) {`,
      `    last_${task.name} += ${task.period}UL;`,
      `    ${task.name}();`,
      "  }"]),
    "}", "}", ""].join("\n");

  const seen: Partial<Record<InterfaceKind, number>> = {};
  const cyclic = tasks.filter(task => task.kind === "cyclic");
  const halted = haltedByFlow(flow), started = startedByFlow(flow);
  const parts = [
    ...interfaces.map(entry => { const index = seen[entry.kind] ?? 0; seen[entry.kind] = index + 1; return interfacePart(entry, index); }),
    ...resources.map(resourcePart),
    ...tasks.map(task => taskPart(task, cyclic.indexOf(task), halted.has(task.name), started.has(task.name))),
  ];
  const includes = new Set(["<Arduino.h>", ...parts.flatMap(part => part.includes ?? [])]);
  return [generatedMark, "#pragma once", ...[...includes].map(include => `#include ${include}`), "", ...declare,
    "namespace core_studio {",
    ...(cyclic.length ? [
      "// Gemessene Zeiten in Mikrosekunden; die eingebaute Diagnose meldet sie.",
      "struct Cycle { const char *name; uint32_t wanted; volatile uint32_t run; volatile uint32_t cycle; };",
      `inline Cycle cycles[] = { ${cyclic.map(task => `{"${task.name}", ${task.period * 1000}UL, 0, 0}`).join(", ")} };`] : []),
    ...[...new Set(tasks.flatMap(task => task.next ?? []))].map(next => `inline void ${next}_trigger();`),
    ...parts.flatMap(part => ["", ...part.code]),
    ...flowCode(flow),
    "",
    "// Startet alles. OpenMCI ruft das am Anfang von setup() auf.",
    "inline bool begin() {",
    "  static bool started = false;",
    "  if (started) return true;",
    "  started = true;",
    "  bool ok = true;",
    ...parts.flatMap(part => part.begin.map(line => `  ${line}`)),
    "  return ok;",
    "}", "}", ""].join("\n");
}

/** Tasks whose function the sketch does not contain yet. */
export function missingFunctions(tasks: Task[], sources: string[]): Task[] {
  return tasks.filter(task => !sources.some(text => new RegExp(`\\bvoid\\s+${task.name}\\s*\\([^)]*\\)\\s*\\{`).test(text)));
}

/** Empty functions for those tasks, appended to the sketch once and from then on owned by the user. */
export function taskStubs(tasks: Task[]): string {
  return tasks.map(task => `\n// ${task.kind === "cyclic" ? `Läuft alle ${task.period} ms` : task.kind === "event" ? `Läuft nach core_studio::${task.name}_trigger()` : "Läuft einmal"}\nvoid ${task.name}() {\n}\n`).join("");
}
