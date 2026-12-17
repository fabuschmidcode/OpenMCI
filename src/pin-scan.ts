// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads from a sketch written by hand which pins it uses, and how. It only reads; the code stays as it is.
// Pure data and text, so it can be tested without React or Tauri.
import { cppLanguage } from "@codemirror/lang-cpp";
import { modeAllowed, type BoardPins, type Mode, type Pins } from "./board-pins.ts";
import { argumentsOf, calculate, constantsIn, lineAt, type SourceText } from "./rtos-scan.ts";

export type FoundPin = { gpio: number; mode: Mode; name: string; path: string; line: number };

/** The LED on the board, where the board package names one plain pin for it. */
const leds: Record<string, number> = { "xiao-esp32s3": 21, "esp32-devkit-v1": 2 };

/** Names the board package gives the pins, such as D3 or LED_BUILTIN. */
export function boardNames(board: string, layout: BoardPins | undefined): Record<string, number> {
  const names: Record<string, number> = {};
  for (const [gpio, printed] of Object.entries(layout?.printed ?? {})) if (/^(D\d+|TX|RX)$/.test(printed)) names[printed] = Number(gpio);
  if (Object.hasOwn(leds, board)) names.LED_BUILTIN = leds[board];
  return names;
}

/** What a call says about its first argument. The higher `sure`, the more it counts. */
const uses: Record<string, { mode?: Mode; sure: number }> = {
  pinMode: { sure: 2 },
  analogRead: { mode: "analog", sure: 3 }, analogReadMilliVolts: { mode: "analog", sure: 3 }, touchRead: { mode: "touch", sure: 3 }, dacWrite: { mode: "dac", sure: 3 },
  ledcAttach: { mode: "pwm", sure: 3 }, ledcAttachPin: { mode: "pwm", sure: 3 }, ledcAttachChannel: { mode: "pwm", sure: 3 }, analogWrite: { mode: "pwm", sure: 3 },
  digitalWrite: { mode: "output", sure: 1 }, digitalRead: { mode: "input", sure: 1 }, attachInterrupt: { mode: "input", sure: 1 },
};
const pinModes: Record<string, Mode> = { INPUT: "input", INPUT_PULLUP: "pullup", INPUT_PULLDOWN: "input", OUTPUT: "output", OUTPUT_OPEN_DRAIN: "output" };
const mentioned = (text: string) => Object.keys(uses).some(name => text.includes(name));

/** Variables at the start of a line with a number: `int ledPin = 13;` */
function globalsIn(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of text.matchAll(/^(?:[A-Za-z_][\w:]*[ \t]+)+([A-Za-z_]\w*)[ \t]*=[ \t]*([^;,{}"\r\n]+);/gm)) found.set(match[1], match[2]);
  return found;
}

/** Every pin the code uses, by number. `names` are those of the board. */
export function scanPins(sources: SourceText[], names: Record<string, number> = {}): FoundPin[] {
  const files = sources.filter(source => mentioned(source.text));
  if (!files.length) return [];
  const known = sources.map(source => ({ source, values: new Map([...globalsIn(source.text), ...constantsIn(source.text)]) }));
  const look = (file: SourceText) => (name: string) => known.find(entry => entry.source === file)?.values.get(name) ?? known.find(entry => entry.values.has(name))?.values.get(name)
    ?? (Object.hasOwn(names, name) ? String(names[name]) : /^GPIO_NUM_(\d+)$/.exec(name)?.[1]);
  const found = new Map<number, FoundPin & { sure: number }>();
  for (const file of files) {
    cppLanguage.parser.parse(file.text).iterate({
      enter(ref) {
        if (ref.name !== "CallExpression" || !ref.node.firstChild) return;
        const called = file.text.slice(ref.node.firstChild.from, ref.node.firstChild.to);
        const args = Object.hasOwn(uses, called) ? argumentsOf(ref.node.getChild("ArgumentList"), file) : [];
        if (!args.length) return;
        const use = uses[called];
        const pin = args[0].text.replace(/^digitalPinToInterrupt ?\( ?(.+?) ?\)$/, "$1");
        const gpio = calculate(pin, look(file));
        const mode = use.mode ?? pinModes[args[1]?.text ?? ""];
        if (gpio === undefined || !Number.isInteger(gpio) || gpio < 0 || gpio > 56 || !mode) return;
        const before = found.get(gpio);
        if (before && before.sure >= use.sure) return;
        found.set(gpio, { gpio, mode, name: before?.name || (/^[A-Za-z_]\w*$/.test(pin) ? pin : ""), path: before?.path ?? file.path, line: before?.line ?? lineAt(file.text, ref.from), sure: use.sure });
      },
    });
  }
  return [...found.values()].sort((a, b) => a.gpio - b.gpio).map(({ sure: _sure, ...pin }) => pin);
}

/** The found pins as an assignment of the Pin-Designer; pins the board does not offer for this are left out. */
export function foundAssignment(found: FoundPin[], layout: BoardPins | undefined): Pins {
  const pins: Pins = {};
  if (layout) for (const { gpio, mode, name } of found) if (modeAllowed(layout, gpio, mode)) pins[gpio] = { mode, name: name.slice(0, 40) };
  return pins;
}
