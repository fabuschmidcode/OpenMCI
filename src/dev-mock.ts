// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Browser preview only (`npm run dev` outside Tauri): answers the Tauri commands with sample data,
 * so every view can be looked at without hardware. Never part of the built app.
 */
type Args = Record<string, any>;

const blink = `// ESP-Now Fernsteuerung – Sender
#include <WiFi.h>
#include <esp_now.h>

const int TASTER = 2;

void setup() {
  Serial.begin(115200);
  pinMode(TASTER, INPUT_PULLUP);
  WiFi.mode(WIFI_STA);
}

void loop() {
  bool gedrueckt = digitalRead(TASTER) == LOW;
  Serial.println(gedrueckt ? "Taste" : "-");
  delay(200);
}
`;
const emptySketch = "void setup() {\n\n}\n\nvoid loop() {\n\n}\n";
const receiver = blink.replace("Sender", "Empfänger").replace("TASTER = 2", "LED = 3");
const root = "C:\\OpenMCI\\Projekte";
const sketchFile = (project: string, sketch: string) => `${root}\\${project.replaceAll("/", "\\")}\\Sketches\\${sketch}\\${sketch}.ino`;
const remote = "ESP-Projekte/Funk/ESP-Now Fernsteuerung";
const senderPath = sketchFile(remote, "Sender");
const receiverPath = sketchFile(remote, "Empfaenger");
const debugPath = sketchFile(remote, "Debug");
const rtosPath = sketchFile("Wetterstation", "Innen");
// FreeRTOS written by hand, for the view that recognises it.
const rtosSketch = `#include <Arduino.h>

QueueHandle_t messwerte;
SemaphoreHandle_t i2cFrei;
TaskHandle_t alarmTask = NULL;
const int SUMMER = 4;
const int TASTER = D1;

// Liest den Sensor und gibt den Wert weiter.
void messen(void *parameter) {
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    float wert = 0;
    if (xSemaphoreTake(i2cFrei, portMAX_DELAY)) {
      wert = analogRead(1) / 100.0;
      xSemaphoreGive(i2cFrei);
    }
    xQueueSend(messwerte, &wert, 0);
    if (wert > 30) xTaskNotifyGive(alarmTask);
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(500));
  }
}

void anzeigen(void *parameter) {
  float wert;
  for (;;) {
    if (xQueueReceive(messwerte, &wert, portMAX_DELAY) == pdTRUE) Serial.println(wert);
  }
}

void alarm(void *parameter) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    digitalWrite(2, HIGH);
  }
}

// Startet einen Task und meldet, wenn das nicht geht.
void starte(TaskFunction_t task, const char *name, int prioritaet) {
  if (xTaskCreate(task, name, 4096, NULL, prioritaet, NULL) != pdPASS) Serial.println(name);
}

void setup() {
  Serial.begin(115200);
  messwerte = xQueueCreate(10, sizeof(float));
  i2cFrei = xSemaphoreCreateMutex();
  pinMode(SUMMER, OUTPUT);
  pinMode(TASTER, INPUT_PULLUP);
  starte(anzeigen, "Anzeige", 1);
  xTaskCreate(alarm, "Alarm", 2048, NULL, 3, &alarmTask);
  delay(200);
  xTaskCreatePinnedToCore(messen, "Messen", 4096, NULL, 2, NULL, 1);
}

void loop() {
  delay(1000);
}
`;
const files: Record<string, string> = { [rtosPath]: rtosSketch,  [senderPath]: blink, [receiverPath]: receiver, [debugPath]: blink };
// localStorage "mock-tools" = "missing" (no board package) or "nocli" shows the setup on the start page.
const toolMode = localStorage.getItem("mock-tools");
let tools: Args = { source: "bundled", cli: toolMode === "nocli" ? null : "1.6.0", cliError: toolMode === "nocli" ? "Arduino CLI wurde nicht gefunden." : null,
  esp32: toolMode ? null : "4.0.0", avr: null, esptool: !toolMode, linkFixMissing: [], recommendedEsp32: "4.0.0" };
const ago = (hours: number) => Math.round(Date.now() / 1000 - hours * 3600);
const same = (sketch: string) => ({ sketch, state: "same", added: 0, removed: 0 });
// localStorage "mock-library" = "empty" shows the library without any project.
const groups: Args[] = localStorage.getItem("mock-library") === "empty" ? [] : [
  { name: remote, versions: ["V1", "V2", "V3", "auto_20261205_101500"], targets: [
    { name: "Debug", path: debugPath, board: null, device: null },
    { name: "Empfaenger", path: receiverPath, board: "esp32-devkit-v1", device: "dev-rx" },
    { name: "Sender", path: senderPath, board: "xiao-esp32s3", device: "dev-tx" },
  ] },
  { name: "Wetterstation", versions: [], targets: [{ name: "Aussen", path: sketchFile("Wetterstation", "Aussen"), board: "xiao-esp32s3", device: null }, { name: "Innen", path: rtosPath, board: "xiao-esp32s3", device: null }] },
];
let folders = groups.length ? ["Arduino-Projekte", "ESP-Projekte", "ESP-Projekte/Funk"] : [];
const within = (item: string, folder: string) => item === folder || item.startsWith(`${folder}/`);
const histories: Record<string, Args> = { [remote]: {
  working: [same("Debug"), same("Empfaenger"), { sketch: "Sender", state: "changed", added: 3, removed: 1 }],
  versions: [
    { name: "V3", note: "Debug-Sketch zum Mitlesen der Pakete", created: ago(2), changes: [
      { sketch: "Debug", state: "new", added: 17, removed: 0 }, { sketch: "Empfaenger", state: "changed", added: 14, removed: 2 }, same("Sender")] },
    { name: "auto_20261205_101500", note: "Automatisch gesichert vor Wiederherstellung von Sender aus V1", created: ago(30), changes: [same("Empfaenger"), { sketch: "Sender", state: "changed", added: 1, removed: 6 }] },
    { name: "V2", note: "Taster entprellt, Status-LED", created: ago(52), changes: [same("Empfaenger"), { sketch: "Sender", state: "changed", added: 9, removed: 3 }] },
    { name: "V1", note: "Erste Version", created: ago(170), changes: [{ sketch: "Empfaenger", state: "new", added: 17, removed: 0 }, { sketch: "Sender", state: "new", added: 17, removed: 0 }] },
  ],
} };
const groupOf = (name: string) => groups.find(group => group.name === String(name).trim());
const historyOf = (name: string) => histories[name] ??= {
  versions: [], working: (groupOf(name)?.targets ?? []).map((target: Args) => ({ sketch: target.name, state: "new", added: 17, removed: 0 })),
};
const settings: Record<string, Args> = {
  [senderPath]: {
    version: 1, board: "xiao-esp32s3", pins: {}, xiaoPins: { 2: { mode: "pullup", name: "Taster" }, 4: { mode: "output", name: "Status-LED" }, 5: { mode: "analog", name: "Poti" } },
    layouts: [], activeLayout: "", arduinoTools: {}, device: "dev-tx",
  },
  [rtosPath]: { version: 1, board: "xiao-esp32s3", pins: {}, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {} },
  [receiverPath]: { version: 1, board: "esp32-devkit-v1", pins: { 25: { mode: "dac", name: "Motor" } }, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {}, device: "dev-rx" },
};
let devices: Args[] = [
  { uid: "dev-tx", id: "TX-01", name: "ESP-Now TX", board: "xiao-esp32s3", baseMac: "84:FC:E6:01:AB:CD", chip: "ESP32-S3", stationMac: "84:FC:E6:01:AB:CD", apMac: "84:FC:E6:01:AB:CE", bluetoothMac: "84:FC:E6:01:AB:CF", usbKey: "303a:1001:84FCE601ABCD", lastPort: "COM5", notes: "Handsender" },
  { uid: "dev-rx", id: "RX-01", name: "ESP-Now RX", board: "esp32-devkit-v1", baseMac: "24:6F:28:11:22:33", chip: "ESP32", stationMac: "24:6F:28:11:22:33", apMac: "24:6F:28:11:22:34", bluetoothMac: "24:6F:28:11:22:35", usbKey: "", lastPort: "COM7", notes: "" },
];
const ports = [
  { address: "COM5", label: "COM5", protocol_label: "Serial Port (USB)", properties: { vid: "0x303A", pid: "0x1001", serialNumber: "84FCE601ABCD" } },
  { address: "COM18", label: "COM18", protocol_label: "Serial Port (USB)", properties: { vid: "0x303A", pid: "0x1001", serialNumber: "3C8427000001", usbHub: "0029" } },
  { address: "COM19", label: "COM19", protocol_label: "Serial Port (USB)", properties: { vid: "0x1A86", pid: "0x55D3", serialNumber: "5734000001", usbHub: "0029" } },
  { address: "COM7", label: "COM7", protocol_label: "Serial Port (USB)", properties: { vid: "0x10C4", pid: "0xEA60", serialNumber: "0001" } },
];
const idfMain = `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

void app_main(void)
{
    int count = 0;
    for (;;) {
        printf("Hallo von OpenMCI %d\\n", count++);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
`;
const frameworkOf = (path: string) => /\.(c|cpp)$/i.test(path) ? "esp-idf" : "arduino";
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("\\"));
const mainOf = (path: string) => frameworkOf(path) === "esp-idf" ? path : `${folderOf(path)}\\${folderOf(path).split("\\").at(-1)}.ino`;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let tick = 0;
// Interfaces in the simulated test program and the answers it still owes.
let testBuses: Args[] = [];
let busLines: string[] = [];
const toHex = (bytes: number[]) => bytes.map(byte => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
function reportBuses(): string[] {
  const lines = testBuses.flatMap((bus, index) => {
    const signals = ({ uart: ["rx", "tx"], i2c: ["sda", "scl"], spi: ["sck", "miso", "mosi", "cs"], twai: ["rx", "tx"] } as Record<string, string[]>)[bus.kind];
    const state = `CS_BUS,${index},${bus.kind},${signals.map(name => bus.pins[name] ?? -1).join(".")},${bus.speed},${bus.kind === "uart" && bus.speed === 9600 ? "frame" : "ok"}`;
    if (tick % 4) return [];
    return [state, ...bus.kind === "uart" ? [`CS_RX,${index},Temperatur ${(21 + Math.sin(tick / 6)).toFixed(1)} %C2%B0C%0D%0A`]
      : bus.kind === "i2c" ? [`CS_I2C,${index},3C.68`] : bus.kind === "twai" ? [`CS_CAN,${index},7DF,${toHex([2, tick % 256])}`, `CS_CAN,${index},18DAF110x,0341`] : []];
  });
  const answers = busLines;
  busLines = [];
  return [...lines, ...answers];
}
let extensions: Args[] = [{ file: "beispiel.json", error: null, extension: { apiVersion: 1, name: "Beispiel", version: "1.0", description: "Zeigt, wie eine Erweiterung aussieht", permissions: ["templates"], templates: [{ name: "Beispiel-Vorlage", source: "void setup() {}" + String.fromCharCode(10) + "void loop() {}" }], boards: [] } }];

/** Events of the backend: who listens, and the functions Tauri gave out for that. */
const callbacks = new Map<number, (event: unknown) => void>();
let listeners: { id: number; event: string; handler: number }[] = [];
let lastId = 0;
function emit(event: string, payload: unknown) {
  for (const entry of listeners.filter(entry => entry.event === event)) callbacks.get(entry.handler)?.({ event, id: entry.id, payload });
}
// localStorage "mock-addons" = "missing" shows the helper programs before their download.
let addons = localStorage.getItem("mock-addons") !== "missing";
const simulated = { run: 0, timer: 0, round: 0, button: 1, analog: 0 };
function simulate() {
  clearInterval(simulated.timer);
  const run = ++simulated.run;
  Object.assign(simulated, { round: 0, button: 1, analog: 0 });
  const send = (text: string, pins: string[] = []) => emit("simulator", { run, text, pins, ended: null });
  simulated.timer = window.setInterval(() => {
    if (!simulated.round++) return send("ESP-ROM:esp32s3-20210327\r\nrst:0x1 (POWERON),boot:0x4 (SPI_FLASH_BOOT)\r\n", ["2 U 1", "5 A 0"]);
    send(`Runde ${simulated.round}: Taster ${simulated.button}\r\n`, [`4 O ${simulated.round % 2}`, `6 W ${simulated.round * 20 % 256}`]);
  }, 500);
  return run;
}

// A tiny stand-in for clangd: knows two functions and complains about the word "gibtEsNicht".
let helped = 0;
function answer(session: number, message: Args) {
  const reply = (content: Args) => emit("code-help", { session, text: JSON.stringify({ jsonrpc: "2.0", ...content }) });
  const uri = message.params?.textDocument?.uri;
  const at = message.params?.position;
  if (message.method === "textDocument/didOpen" || message.method === "textDocument/didChange") {
    const text: string = message.params.textDocument.text ?? message.params.contentChanges[0].text;
    const diagnostics = text.split("\n").flatMap((line, row) => [...line.matchAll(/gibtEsNicht/g)].map(({ index }) => ({ severity: 1,
      message: "Use of undeclared identifier 'gibtEsNicht'", range: { start: { line: row, character: index }, end: { line: row, character: index + 11 } } })));
    return reply({ method: "textDocument/publishDiagnostics", params: { uri, version: message.params.textDocument.version, diagnostics } });
  }
  if (message.id === undefined) return;
  const start = at && { line: at.line, character: Math.max(0, at.character - 4) };
  reply({ id: message.id, result: message.method === "textDocument/completion" ? { isIncomplete: false, items: ["digitalRead(${1:uint8_t pin})", "digitalWrite(${1:uint8_t pin}, ${2:uint8_t val})"].map((newText, index) => (
      { label: newText.replace(/\$\{\d:([^}]*)\}/g, "$1"), kind: 3, detail: index ? "void" : "int", insertTextFormat: 2, textEdit: { range: { start, end: at }, newText } })) }
    : message.method === "textDocument/hover" ? { contents: { kind: "plaintext", value: "function digitalRead\n\n→ int\n\nint digitalRead(uint8_t pin)" } }
    : message.method === "textDocument/definition" ? [{ uri, range: { start: { line: 6, character: 5 }, end: { line: 6, character: 10 } } }]
    : message.method === "textDocument/rename" ? { changes: { [uri]: [{ newText: message.params.newName, range: { start: at, end: { ...at, character: at.character + 6 } } }] } }
    : message.method === "textDocument/formatting" ? [] : {} });
}

async function command(cmd: string, args: Args): Promise<unknown> {
  switch (cmd) {
    case "plugin:event|listen": listeners.push({ id: ++lastId, event: args.event, handler: args.handler }); return lastId;
    case "plugin:event|unlisten": listeners = listeners.filter(entry => entry.id !== args.eventId); return null;
    case "addon_status": return [{ id: "simulator", ready: addons, bytes: addons ? 0 : 74492740 }, { id: "clangd", ready: addons, bytes: addons ? 0 : 15000000 }];
    case "install_addon": for (let percent = 0; percent <= 100; percent += 20) { emit("addon", percent); await delay(250); } addons = true; return null;
    case "prepare_wifi_update": return `${folderOf(args.path)}\\wlan_geheim.h`;
    case "find_wifi_boards": await delay(500); return [{ address: "192.168.1.50", name: "esp32s3-a1b2c3.local" }];
    case "upload_over_wifi": await delay(900); return { success: true, stdout: `Programm über WLAN an ${args.address} gesendet.`, stderr: "" };
    case "start_code_help": await delay(900); return ++helped;
    case "stop_code_help": return null;
    case "send_code_help": answer(args.session, JSON.parse(args.message)); return null;
    case "start_simulator": await delay(600); return { success: true, stdout: "Der Sketch verwendet 299361 Bytes (8%) des Programmspeicherplatzes. Das Maximum sind 3342336 Bytes.", stderr: "", run: simulate() };
    case "stop_simulator": clearInterval(simulated.timer); return null;
    case "write_simulator": emit("simulator", { run: simulated.run, text: `Empfangen: ${args.text}`, pins: [], ended: null }); return null;
    case "set_simulator_pin": if (args.pin === 2) simulated.button = args.value; return null;
    case "list_ports": await delay(150); return ports;
    case "usb_port_snapshot": return ports.map(port => port.address);
    case "load_devices": return devices;
    case "list_printers": return ["Microsoft Print to PDF", "Brother PT-P700"];
    case "print_label": return null;
    case "save_devices": devices = args.devices; return null;
    case "list_sketch_files": { const folder = folderOf(args.path); return Object.keys(files).filter(file => folderOf(file) === folder)
      .map(file => ({ name: file.slice(folder.length + 1), path: file, main: file === mainOf(file) })).sort((a, b) => Number(b.main) - Number(a.main)); }
    case "create_sketch_file": { const path = `${folderOf(args.path)}\\${args.name}`; files[path] = /\.h(pp)?$/.test(path) ? "#pragma once\n" : ""; return { path, main: mainOf(path), source: files[path], framework: frameworkOf(mainOf(path)) }; }
    case "rename_task_block": { const at = (name: string) => `${folderOf(args.path)}\\${name}`; const [from, to] = [at(args.from), at(args.to)];
      if (files[to] !== undefined && from.toLowerCase() !== to.toLowerCase()) throw `«${args.to}» gibt es schon.`;
      const text = files[from]; delete files[from]; files[to] = text; return { path: to, main: mainOf(to), source: text, framework: "arduino" }; }
    case "delete_task_block": delete files[`${folderOf(args.path)}\\${args.name}`]; return null;
    case "search_sketch": return Object.entries(files).filter(([file]) => folderOf(file) === folderOf(args.path)).flatMap(([path, text]) => text.split("\n").flatMap((line, index) =>
      line.toLowerCase().includes(String(args.query).toLowerCase()) ? [{ file: path.slice(folderOf(path).length + 1), path, line: index + 1, column: 1, text: line.trim() }] : []));
    case "open_sketch": return { path: args.path, main: mainOf(args.path), source: files[args.path] ?? (frameworkOf(args.path) === "esp-idf" ? idfMain : blink), framework: frameworkOf(args.path) };
    case "create_idf_project": {
      const path = `${args.location}\\main\\main.c`;
      files[path] = idfMain;
      settings[path] = { version: 1, board: "", pins: {}, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {}, framework: "esp-idf", idfChip: "esp32s3" };
      return { path, source: idfMain, framework: "esp-idf" };
    }
    // localStorage "mock-idf" = "none" shows the state without any installation.
    case "idf_installations": await delay(200); return localStorage.getItem("mock-idf") === "none" ? []
      : [{ path: "C:\\Espressif\\frameworks\\esp-idf-v5.3.1", version: "5.3.1" }, { path: "C:\\Espressif\\frameworks\\esp-idf-v5.1.4", version: "5.1.4" }];
    case "compile_idf": case "upload_idf": await delay(900);
      return { success: true, stdout: "Project build complete.\nFirmware-Build gespeichert: C:\\Demo\\Firmware-Builds\\1-.tmpDemo", stderr: "" };
    case "create_sketch": return { path: args.location, source: emptySketch, framework: "arduino" };
    case "project_settings": return settings[mainOf(args.path)] ?? { version: 1, board: "", pins: {}, xiaoPins: {}, layouts: [], activeLayout: "", arduinoTools: {} };
    case "save_project_settings": {
      settings[mainOf(args.path)] = args.settings;
      for (const group of groups) for (const target of group.targets) if (target.path === mainOf(args.path)) target.device = args.settings.device ?? null;
      return null;
    }
    case "save_sketch": files[args.path] = args.source; return null;
    case "library_folder": return root;
    case "list_project_groups": return structuredClone(groups);
    case "list_project_folders": return [...folders].sort((a, b) => a.localeCompare(b));
    case "create_project_folder": folders.push(args.folder); return null;
    case "remove_project_folder": folders = folders.filter(folder => folder !== args.folder); return null;
    case "set_project_icon": groups.find(group => group.name === args.group)!.icon = args.icon; return null;
    case "set_project_cover": groups.find(group => group.name === args.group)!.cover = args.source ? String(Date.now()) : null; return null;
    case "project_cover": return groups.find(group => group.name === args.group)?.cover
      ? `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 160"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#2f6feb"/><stop offset="1" stop-color="#1f9d6b"/></linearGradient></defs><rect width="400" height="160" fill="url(#g)"/><circle cx="320" cy="50" r="26" fill="#fff" opacity=".7"/></svg>')}`
      : null;
    case "copy_library_item": {
      const parts = String(args.item).split("/");
      const taken = [...folders, ...groups.map(group => group.name)];
      let copy = "";
      for (let number = 1; !copy || taken.includes(copy); number++) copy = [...parts.slice(0, -1), `${parts.at(-1)} Kopie${number > 1 ? ` ${number}` : ""}`].join("/");
      const rename = (item: string) => copy + item.slice(args.item.length);
      folders.push(...folders.filter(folder => within(folder, args.item)).map(rename));
      for (const group of groups.filter(entry => within(entry.name, args.item))) {
        const clone = structuredClone(group);
        clone.name = rename(group.name);
        if (histories[group.name]) histories[clone.name] = structuredClone(histories[group.name]);
        for (const target of clone.targets) {
          const path = sketchFile(clone.name, target.name);
          files[path] = files[target.path] ?? blink;
          if (settings[target.path]) settings[path] = structuredClone(settings[target.path]);
          target.path = path;
        }
        groups.push(clone);
      }
      return copy;
    }
    case "move_library_item": case "rename_library_item": {
      const parts = String(args.item).split("/");
      const moved = cmd === "rename_library_item" ? [...parts.slice(0, -1), String(args.name).trim()].join("/")
        : `${args.destination ? `${args.destination}/` : ""}${parts.at(-1)}`;
      const rename = (item: string) => within(item, args.item) ? moved + item.slice(args.item.length) : item;
      folders = folders.map(rename);
      for (const group of groups) {
        if (!within(group.name, args.item)) continue;
        const next = rename(group.name);
        if (histories[group.name]) { histories[next] = histories[group.name]; delete histories[group.name]; }
        for (const target of group.targets) {
          const path = sketchFile(next, target.name);
          files[path] = files[target.path] ?? blink;
          if (settings[target.path]) settings[path] = settings[target.path];
          target.path = path;
        }
        group.name = next;
      }
      return moved;
    }
    case "add_project_target": {
      await delay(200);
      if (args.create) {
        if (groupOf(args.group)) throw "Ein Projekt mit diesem Namen gibt es schon.";
        groups.push({ name: args.group.trim(), versions: [], targets: [] });
        groups.sort((a, b) => a.name.localeCompare(b.name));
      }
      const group = groupOf(args.group)!;
      const path = sketchFile(group.name, args.target);
      files[path] = emptySketch;
      group.targets.push({ name: args.target, path, board: null, device: null });
      delete histories[group.name]?.working;
      if (histories[group.name]) histories[group.name].working = [...group.targets.map((target: Args) => same(target.name)).filter((change: Args) => change.sketch !== args.target), { sketch: args.target, state: "new", added: 17, removed: 0 }];
      return { path, source: emptySketch, framework: "arduino" };
    }
    case "discard_project_item": {
      const index = groups.findIndex(group => group.name === args.group);
      if (args.target) groups[index].targets = groups[index].targets.filter((target: Args) => target.name !== args.target);
      else groups.splice(index, 1);
      return null;
    }
    case "project_history": return structuredClone(historyOf(args.group));
    case "save_group_version": {
      const history = historyOf(args.group);
      history.versions.unshift({ name: args.version, note: args.note ?? "", created: ago(0), changes: history.working });
      history.working = groupOf(args.group)!.targets.map((target: Args) => same(target.name));
      groupOf(args.group)!.versions.push(args.version);
      return null;
    }
    case "copy_group_version": {
      const source = groupOf(args.group)!;
      groups.push({ name: args.destination, versions: [], targets: source.targets.map((target: Args) => ({ ...target, path: sketchFile(args.destination, target.name) })) });
      return null;
    }
    case "version_source": return blink.replace("delay(200)", `delay(${50 * (Number(String(args.version).slice(1)) || 9)})`)
      .replace("const int TASTER = 2;\n", args.version === "V1" ? "" : "const int TASTER = 2;\n");
    case "resolve_sketch_includes": return (args.headers as string[]).map(header => ({ header, status: "available", detail: "Im Boardpaket enthalten", location: null, candidates: [] }));
    case "compile_sketch":
    case "upload_sketch": {
      await delay(900);
      const wrong = Object.entries(files).find(([path, text]) => folderOf(path) === folderOf(args.path) && text.includes("FEHLER"));
      if (wrong) return { success: false, stdout: "", stderr: `${wrong[0]}:${wrong[1].slice(0, wrong[1].indexOf("FEHLER")).split("\n").length}:3: error: 'FEHLER' was not declared in this scope\nexit status 1` };
      return { success: true, stdout: "Der Sketch verwendet 268 412 Bytes (20%) des Programmspeicherplatzes. Das Maximum sind 1310720 Bytes.\nGlobale Variablen verwenden 18 840 Bytes (5%) des dynamischen Speichers. Das Maximum sind 327680 Bytes.", stderr: "" };
    }
    case "write_generated_file": { const path = `${folderOf(args.path)}\\${args.name}`; if (args.content) files[path] = args.content; else delete files[path]; return null; }
    case "load_extensions": return structuredClone(extensions);
    case "save_extension": extensions = [...extensions.filter(entry => entry.extension.name !== args.extension.name), { file: "eigene.json", error: null, extension: args.extension }]; return structuredClone(extensions);
    case "remove_extension": extensions = extensions.filter(entry => entry.file !== args.file); return structuredClone(extensions);
    case "list_builds": return [{ id: "1-.tmpA", built_at: ago(1), sketch: senderPath, fqbn: "esp32:esp32:XIAO_ESP32S3", platform_version: "4.0.0", profile: "", libraries: {}, artifacts: [{ file: "Sender.ino.bin", bytes: 1001380 }], uploaded: true },
      { id: "2-.tmpB", built_at: ago(50), sketch: receiverPath, fqbn: "esp32:esp32:esp32doit-devkit-v1", platform_version: "4.0.0", profile: "Release", libraries: { "Adafruit NeoPixel": "1.12.3" }, artifacts: [{ file: "Empfaenger.ino.bin", bytes: 820000 }], uploaded: false }];
    case "build_details": return { log: "Der Sketch verwendet 1001380 Bytes (29%) des Programmspeicherplatzes. Das Maximum sind 3342336 Bytes.\nGlobale Variablen verwenden 54208 Bytes (16%) des dynamischen Speichers, 273472 Bytes für lokale Variablen verbleiben. Das Maximum sind 327680 Bytes.",
      partitions: [{ label: "nvs", kind: "data", offset: 0x9000, size: 0x5000 }, { label: "app0", kind: "app", offset: 0x10000, size: 0x330000 }] };
    case "git_overview": return { installed: true, repo: localStorage.getItem("mock-git") !== "none", branch: "main", branches: ["main", "versuch"], merging: false, remote: "", ahead: null, behind: null,
      changes: [{ state: " M", path: "Sketches/Sender/Sender.ino" }, { state: "??", path: "Sketches/Sender/funk.h" }], log: [{ id: "a1b2c3d", date: ago(5), author: "Demo", subject: "Erster Stand" }] };
    case "git_diff": return "@@ -1,2 +1,2 @@\n-delay(200);\n+delay(100);";
    case "git_branch": return "Erledigt";
    case "update_project_doc": return `${args.folder}\\Dokumentation.md`;
    case "store_library_version": await delay(600); return null;
    case "missing_library_versions": return [];
    case "board_options": await delay(300); return [
      { option: "PartitionScheme", option_label: "Partition Scheme", values: [{ value: "default", value_label: "Default 4MB with spiffs", selected: true }, { value: "huge_app", value_label: "Huge APP (3MB No OTA/1MB SPIFFS)", selected: false }] },
      { option: "PSRAM", option_label: "PSRAM", values: [{ value: "disabled", value_label: "Disabled", selected: true }, { value: "opi", value_label: "OPI PSRAM", selected: false }] }];
    case "flash_live_test": await delay(900); testBuses = args.buses; return { success: true, stdout: "Testprogramm geladen (Beispiel).", stderr: "" };
    case "control_live_output": {
      const { action, bus, address, read, data } = args.command;
      const kind = action === "bus" ? testBuses[bus]?.kind : "";
      if (kind === "uart") busLines.push(`CS_RX,${bus},Echo: ${toHex(data).replace(/../g, "%$&")}`);
      if (kind === "i2c") busLines.push(address === 0x3c ? `CS_XFER,${bus},${address},2,` : `CS_XFER,${bus},${address},0,${toHex(Array.from({ length: read }, (_, index) => (data[0] + index + tick) % 256))}`);
      if (kind === "spi") busLines.push(`CS_XFER,${bus},${address},0,${toHex(data.map((_: number, index: number) => [0xff, 0xef, 0x40, 0x18][index % 4]))}`);
      return null;
    }
    case "open_live_pins": case "close_live_pins": return null;
    case "send_live_text": await delay(50); busLines.push(`Echo: ${JSON.stringify(args.text)}`); return null;
    case "read_live_pins": {
      await delay(250);
      tick++;
      return { samples: [{ gpio: 2, kind: "u", value: tick % 8 < 4 ? 1 : 0 }, { gpio: 5, kind: "a", value: 1800 + (tick * 37) % 900 }],
        outputs: [{ gpio: 4, kind: "D", value: 0 }], armed: null, lines: [...reportBuses(), `temperatur:${(21 + Math.sin(tick / 6) * 3).toFixed(2)},feuchte:${(44 + Math.cos(tick / 9) * 6).toFixed(1)}`, ...tick % 4 === 0 ? [`[${tick}] Taste: ${tick % 8 < 4 ? "nein" : "ja"}`] : []] };
    }
    case "search_libraries": return [{ name: "Adafruit NeoPixel", version: "1.12.3", versions: ["1.12.3", "1.12.0"], author: "Adafruit", sentence: "LED-Streifen ansteuern" }];
    case "tool_status": return structuredClone(tools);
    case "install_tools": {
      await delay(1500);
      if (!tools.cli) throw "Arduino CLI wurde nicht gefunden. Öffne «Werkzeuge einrichten» auf der Startseite.";
      const installed = (args.packages as string[]).map(item => item === "esp32" ? "esp32:esp32@4.0.0" : "arduino:avr");
      if (args.packages.includes("esp32")) tools = { ...tools, esp32: "4.0.0", esptool: true, linkFixMissing: [] };
      if (args.packages.includes("avr")) tools = { ...tools, avr: "1.8.8" };
      localStorage.removeItem("mock-tools");
      return { success: true, stderr: "", stdout: ["▶ Paketlisten laden", "Downloading index: package_index.tar.bz2 downloaded",
        ...installed.flatMap(core => [`▶ Boardpaket ${core} installieren (das dauert einige Minuten)`, `Platform ${core} installed`]),
        "▶ Bibliothekskatalog laden", "Leerzeichen-Korrektur für ESP32 4.0.0 gesetzt.", "✔ Fertig"].join("\n") };
    }
    case "board_core_version": return "4.0.0";
    case "arduino_tool_versions": return { cli: "1.6.0", core: "4.0.0" };
    case "firmware_recovery": return "build-123";
    case "plugin:dialog|message": {
      const buttons = args.buttons;
      const [ok, cancel] = buttons?.OkCancelCustom ?? (buttons === "YesNo" ? ["Yes", "No"] : buttons === "OkCancel" ? ["Ok", "Cancel"] : ["Ok", "Ok"]);
      return ok === cancel ? (window.alert(String(args.message)), ok) : window.confirm(String(args.message)) ? ok : cancel;
    }
    // In the console, claudeCall("status") plays a call of Claude Code and shows the answer.
    case "claude_access": return "C:\\OpenMCI\\OpenMCI.exe";
    case "claude_reply": claudeCalls.get(args.id)?.(args); claudeCalls.delete(args.id); return null;
    case "plugin:app|version": return "0.7.0";
    case "plugin:dialog|open": return senderPath;
    case "plugin:dialog|save": return "C:\\Users\\Demo\\Documents\\hallo_idf";
    default: return null;
  }
}

const claudeCalls = new Map<number, (answer: Args) => void>();
(window as any).claudeCall = (tool: string, args: Args = {}) => new Promise(resolve => {
  claudeCalls.set(++lastId, resolve);
  emit("claude-call", { id: lastId, tool, arguments: args });
});

(window as any).__TAURI_INTERNALS__ = {
  invoke: (cmd: string, args: Args = {}) => command(cmd, args),
  transformCallback: (callback: (event: unknown) => void) => { callbacks.set(++lastId, callback); return lastId; },
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
};
// `listen` works without events here; its unlisten needs this hook of the event plugin.
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined };
console.info("OpenMCI: Browser-Vorschau mit Beispieldaten (dev-mock)");
export {};
