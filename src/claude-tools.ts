// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// What Claude Code can do in the open window. claude-tools.json describes these tools to Claude,
// src-tauri/src/claude.rs brings the calls here. No React or Tauri, so it can be tested.
import { assignable, modeAllowed, modes, type BoardPins, type Mode, type Pins } from "./board-pins.ts";
import type { BoardProfile, ProjectGroup } from "./project";

type Args = Record<string, unknown>;
type File = { name: string; path: string };
type Built = { success: boolean; output: string };

/** The window as it is now; only the parts Claude's tools need. */
export type ClaudeApp = {
  sketch?: { main: string; files: File[]; idf: boolean };
  board: string;
  boards: BoardProfile[];
  groups: ProjectGroup[];
  /** More facts for `status`. */
  facts: Record<string, unknown>;
  blocked: { compile?: string; simulate?: string; upload?: string; change?: string };
  serial: { connected: boolean; status: string; lines: string[]; connect?(baud?: number): void; disconnect(): Promise<void> };
  simulator: { running: boolean; message: string; lines: string[]; pins: unknown; send(text: string): void; setPin(pin: number, value: number): void; stop(): void };
  /** Text of a file, unsaved changes included. */
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  /** Adds a file to the open sketch and returns its path. */
  addFile(name: string): Promise<string>;
  create(project: string, sketch: string, isNew: boolean): Promise<void>;
  open(path: string): Promise<void>;
  setBoard(id: string): Promise<void>;
  /** Pins of the chosen board; missing without a pin layout. */
  layout?: BoardPins;
  /** Stores the pin assignment of the open sketch. */
  setPins(pins: Pins): Promise<void>;
  // Nothing comes back if the user said no.
  compile(): Promise<Built | undefined>;
  simulate(): Promise<Built | undefined>;
  upload(): Promise<Built | undefined>;
  searchLibraries(query: string): Promise<{ name: string; description: string; versions: string[] }[]>;
  installLibrary(name: string, version: string): Promise<Built | undefined>;
  saveVersion(title: string): Promise<void>;
};

/** Passwords of the user; the Wi-Fi update keeps them here. */
const secret = /(^|[\\/])wlan_geheim\.h$/i;

const unix = (text: string) => text.replaceAll("\r\n", "\n");

/** The end of a long text; compilers report what matters last. */
export function tail(text: string, limit = 8000) {
  return text.length <= limit ? text : `… (gekürzt)\n${text.slice(-limit)}`;
}

/** Compiler errors with their line, then the end of the output. */
export function buildReport(result: Built, what: string) {
  const errors = result.success ? [] : result.output.split(/\r?\n/).filter(line => /:\d+(:\d+)?: (fatal )?error: /.test(line)).slice(0, 30);
  return [`${what} ${result.success ? "erfolgreich" : "fehlgeschlagen"}.`, ...errors.length ? ["Fehler:", ...errors, ""] : [],
    tail(result.output, result.success ? 2000 : 6000)].join("\n");
}

export function replaceOnce(text: string, from: string, to: string) {
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(count ? `old_text kommt ${count}-mal vor. Nimm mehr Text darum herum.` : "old_text kommt in der Datei nicht vor. Lies sie mit read_file.");
  const at = text.indexOf(from);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/** A text the tool needs. */
function textOf(args: Args, key: string) {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`«${key}» fehlt.`);
  return value;
}

/** A text the tool needs that says something. */
function words(args: Args, key: string) {
  const value = textOf(args, key);
  if (!value.trim()) throw new Error(`«${key}» ist leer.`);
  return value;
}

const optional = (args: Args, key: string) => args[key] === undefined ? "" : textOf(args, key);

function need(reason: string | undefined) {
  if (reason) throw new Error(reason);
}

function sketchOf(app: ClaudeApp) {
  if (!app.sketch) throw new Error("Es ist kein Sketch offen. Verwende open_sketch oder create_sketch.");
  return app.sketch;
}

function find(app: ClaudeApp, name: string): File | undefined {
  const { main, files } = sketchOf(app);
  const wanted = name.trim().replaceAll("\\", "/").toLowerCase();
  if (secret.test(wanted)) throw new Error("Diese Datei enthält Passwörter und bleibt für Claude gesperrt.");
  return wanted ? files.find(file => [file.name, file.path].some(entry => entry.replaceAll("\\", "/").toLowerCase() === wanted))
    : files.find(file => file.path === main) ?? files[0];
}

function existing(app: ClaudeApp, name: string): File {
  const file = find(app, name);
  if (!file) throw new Error(`«${name}» gibt es im offenen Sketch nicht. Dateien: ${sketchOf(app).files.map(entry => entry.name).join(", ")}`);
  return file;
}

function boardOf(app: ClaudeApp, id: string) {
  const board = app.boards.find(entry => entry.id === id);
  if (!board) throw new Error(`Das Board «${id}» gibt es nicht. Die ids zeigt list_boards.`);
  return board;
}

/** `seen` remembers across calls what Claude has read, so that it never overwrites newer text unread. */
export async function runClaudeTool(tool: string, args: Args, app: ClaudeApp, seen: Map<string, string>): Promise<string> {
  const list = (value: unknown) => JSON.stringify(value, null, 1);
  const last = (all: string[]) => tail(all.slice(-(typeof args.lines === "number" ? Math.min(Math.max(Math.trunc(args.lines), 1), 500) : 60)).join("\n"));
  async function store(file: File, text: string) {
    const before = await app.read(file.path);
    await app.write(file.path, before.includes("\r\n") ? unix(text).replaceAll("\n", "\r\n") : text);
    seen.set(file.path, unix(text));
  }
  switch (tool) {
    case "status": return list({
      sketch: app.sketch ? { hauptdatei: app.sketch.main, dateien: app.sketch.files.map(file => file.name), art: app.sketch.idf ? "ESP-IDF" : "Arduino" } : "keiner offen",
      board: app.board || "keines gewählt", ...app.facts,
      kompilieren: app.blocked.compile ?? "möglich", hochladen: app.blocked.upload ?? "möglich",
      simulator: app.simulator.running ? "läuft" : app.blocked.simulate ?? "möglich",
      serieller_monitor: app.serial.status,
    });
    case "list_projects": return list(app.groups.map(group => ({ projekt: group.name, sketches: group.targets.map(target => target.name), versionen: group.versions })));
    case "list_boards": return app.boards.map(board => `${board.id}: ${board.name}`).join("\n");
    case "create_sketch": {
      need(app.blocked.change);
      const project = words(args, "project").trim(), sketch = words(args, "sketch").trim();
      if (!/^\w{1,64}$/.test(sketch)) throw new Error("Der Name des Sketches darf nur Buchstaben ohne Umlaute, Zahlen und Unterstriche enthalten.");
      const known = app.groups.find(group => group.name.toLowerCase() === project.toLowerCase());
      await app.create(known?.name ?? project, sketch, !known);
      return `«${project} › ${sketch}» ist angelegt und offen. Wähle mit set_board das Board.`;
    }
    case "open_sketch": {
      need(app.blocked.change);
      const is = (name: string, key: string) => name.toLowerCase() === words(args, key).trim().toLowerCase();
      const group = app.groups.find(entry => is(entry.name, "project"));
      const target = group?.targets.find(entry => is(entry.name, "sketch"));
      if (!target) throw new Error("Diesen Sketch gibt es nicht. list_projects zeigt alle.");
      await app.open(target.path);
      return `«${group!.name} › ${target.name}» ist offen.`;
    }
    case "set_board": {
      if (sketchOf(app).idf) throw new Error("Bei ESP-IDF wählt der Benutzer den Chip in OpenMCI.");
      const board = boardOf(app, words(args, "board"));
      await app.setBoard(board.id);
      return `Board: ${board.name}`;
    }
    case "set_pins": {
      if (sketchOf(app).idf) throw new Error("Die Pinbelegung gibt es nur für Arduino-Sketches.");
      need(app.blocked.change);
      const { layout } = app;
      if (!layout) throw new Error("Für das gewählte Board gibt es keine Pin-Grafik. Wähle zuerst mit set_board ein Board.");
      if (!Array.isArray(args.pins)) throw new Error("«pins» fehlt.");
      const pins: Pins = {};
      const left: string[] = [];
      for (const entry of args.pins as { gpio?: unknown; mode?: unknown; name?: unknown }[]) {
        const gpio = entry?.gpio, mode = entry?.mode;
        if (typeof gpio !== "number" || !Number.isInteger(gpio) || typeof mode !== "string" || !Object.hasOwn(modes, mode)) throw new Error(`Jeder Pin braucht gpio und mode (${Object.keys(modes).join(", ")}).`);
        if (modeAllowed(layout, gpio, mode as Mode)) pins[gpio] = { mode: mode as Mode, name: typeof entry.name === "string" ? entry.name.trim().slice(0, 40) : "" };
        else left.push(`GPIO ${gpio}: ${!layout.headers.flat().includes(gpio) ? "liegt nicht auf der Stiftleiste" : assignable(layout, gpio, false) ? `«${mode}» geht an diesem Pin nicht` : layout.reserved[gpio] ?? "auf diesem Board nicht frei"}`);
      }
      await app.setPins(pins);
      const count = Object.keys(pins).length;
      return [`${count} ${count === 1 ? "Pin" : "Pins"} in der Pinbelegung gespeichert.`, ...left.length ? ["Nicht eingetragen (im Code trotzdem verwendbar):", ...left] : []].join("\n");
    }
    case "read_file": {
      const file = existing(app, optional(args, "file"));
      const text = unix(await app.read(file.path));
      seen.set(file.path, text);
      return text || "(leere Datei)";
    }
    case "edit_file": {
      const file = existing(app, optional(args, "file"));
      await store(file, replaceOnce(unix(await app.read(file.path)), unix(words(args, "old_text")), unix(textOf(args, "new_text"))));
      return `${file.name} gespeichert.`;
    }
    case "write_file": {
      const name = words(args, "file").trim(), text = textOf(args, "text");
      const file = find(app, name);
      if (!file) {
        await store({ name, path: await app.addFile(name) }, text);
        return `${name} angelegt.`;
      }
      if (seen.get(file.path) !== unix(await app.read(file.path))) throw new Error("Die Datei hat sich geändert oder wurde noch nicht gelesen. Lies sie zuerst mit read_file.");
      await store(file, text);
      return `${file.name} gespeichert.`;
    }
    case "compile": {
      sketchOf(app);
      need(app.blocked.compile);
      const result = await app.compile();
      return result ? buildReport(result, "Kompilieren") : "Nicht kompiliert.";
    }
    case "simulate": {
      sketchOf(app);
      need(app.blocked.simulate);
      const result = await app.simulate();
      return result ? buildReport(result, result.success ? "Start im Simulator" : "Kompilieren") : "Nicht gestartet.";
    }
    case "read_simulator": return [app.simulator.running ? "Läuft." : `Läuft nicht. ${app.simulator.message}`, `Pins: ${JSON.stringify(app.simulator.pins)}`, last(app.simulator.lines)].join("\n");
    case "simulator_input": {
      if (!app.simulator.running) throw new Error("Der Simulator läuft nicht.");
      if (args.text === undefined && args.pin === undefined) throw new Error("Gib text oder pin und value an.");
      if (args.pin !== undefined) {
        if (typeof args.pin !== "number" || typeof args.value !== "number") throw new Error("pin und value müssen Zahlen sein.");
        app.simulator.setPin(args.pin, args.value);
      }
      if (args.text !== undefined) app.simulator.send(textOf(args, "text"));
      return "Gesendet.";
    }
    case "stop_simulator": app.simulator.stop(); return "Simulator beendet.";
    case "upload": {
      sketchOf(app);
      need(app.blocked.upload);
      const result = await app.upload();
      return result ? buildReport(result, "Hochladen") : "Der Benutzer hat das Hochladen abgelehnt. Nicht ohne Rückfrage erneut versuchen.";
    }
    case "connect_serial": {
      if (app.serial.connected) return "Schon verbunden.";
      if (!app.serial.connect) throw new Error("Es ist kein freier USB-Port gewählt. Bitte den Benutzer, links einen zu wählen.");
      app.serial.connect(typeof args.baud === "number" ? args.baud : undefined);
      return "Verbindung wird geöffnet. read_serial zeigt die Zeilen.";
    }
    case "read_serial": return `${app.serial.status}\n${last(app.serial.lines)}`;
    case "disconnect_serial": await app.serial.disconnect(); return "Getrennt.";
    case "search_libraries": return list((await app.searchLibraries(words(args, "query"))).slice(0, 12)
      .map(({ name, description, versions }) => ({ name, description, versions: versions.slice(0, 5) })));
    case "install_library": {
      const name = words(args, "name"), version = words(args, "version");
      const result = await app.installLibrary(name, version);
      return result ? buildReport(result, `Installation von ${name} ${version}`) : "Der Benutzer hat die Installation abgelehnt.";
    }
    case "save_version": {
      sketchOf(app);
      await app.saveVersion(words(args, "title").trim().slice(0, 200));
      return "Version gesichert.";
    }
    default: throw new Error(`Unbekanntes Werkzeug «${tool}».`);
  }
}
