// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Keys and gamepad buttons that switch digital outputs in the live view.

export type Binding = {
  /** KeyboardEvent.code such as "KeyA", or "Pad0" for a gamepad button. */
  input: string; gpio: number;
  /** "hold" is HIGH while pressed, "toggle" changes with every press. */
  mode: "hold" | "toggle";
};

/** The value to write for an input, or nothing. */
export function outputFor(binding: Binding, pressed: boolean, current: number | null | undefined): number | undefined {
  if (binding.mode === "hold") return pressed ? 1 : 0;
  return pressed ? current === 1 ? 0 : 1 : undefined;
}

/** Keys the browser or OpenMCI needs itself. */
export const bindable = (code: string) => /^(Key[A-Z]|Digit\d|Numpad\d|Space|Arrow(Up|Down|Left|Right)|Pad\d{1,2})$/.test(code);

export function inputLabel(input: string) {
  const arrows: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Space: "Leertaste" };
  return arrows[input] ?? input.replace(/^Key|^Digit/, "").replace(/^Numpad/, "Num ").replace(/^Pad/, "Controller ");
}

export function readBindings(text: string | null): Binding[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is Binding => !!entry && bindable(String(entry.input)) && Number.isInteger(entry.gpio) && (entry.mode === "hold" || entry.mode === "toggle")) : [];
  } catch {
    return [];
  }
}
