// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads what the simulator reports (src-tauri/src/simulator.cpp).

/** O output, W PWM, C DAC, I input, U input with pull-up, L input with pull-down, A analog input. */
export type PinKind = "O" | "W" | "C" | "I" | "U" | "L" | "A";
export type SimulatorPin = { pin: number; kind: PinKind; value: number };

export const pinKinds: Record<PinKind, { label: string; input: boolean; max: number }> = {
  O: { label: "Ausgang", input: false, max: 1 },
  W: { label: "PWM", input: false, max: 255 },
  C: { label: "DAC", input: false, max: 255 },
  I: { label: "Eingang", input: true, max: 1 },
  U: { label: "Eingang, Pull-up", input: true, max: 1 },
  L: { label: "Eingang, Pull-down", input: true, max: 1 },
  A: { label: "Analog", input: true, max: 4095 },
};

export function parsePin(line: string): SimulatorPin | undefined {
  const match = /^(\d+) ([OWCIULA]) (\d+)$/.exec(line.trim());
  return match ? { pin: Number(match[1]), kind: match[2] as PinKind, value: Number(match[3]) } : undefined;
}

export function applyPins(pins: Record<number, SimulatorPin>, lines: string[]) {
  const changed = lines.map(parsePin).filter(pin => pin !== undefined);
  return { ...pins, ...Object.fromEntries(changed.map(pin => [pin.pin, pin])) };
}

const kept = 1000;

/** Adds text of the serial port; the last line may still grow. */
export function appendText(lines: string[], text: string): string[] {
  // eslint-disable-next-line no-control-regex
  const parts = ((lines.at(-1) ?? "") + text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r+\n/g, "\n").split("\n");
  return [...lines.slice(0, -1), ...parts].slice(-kept);
}
