// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Pin capabilities and code generation for all boards with a pin layout.
// The data lives in board-pins.json, which the Rust side reads as well.
import data from "./board-pins.json" with { type: "json" };

export type BoardPins = {
  chip: string;
  label: string;
  style: "compact" | "devkit";
  /** Pins checked on real hardware by the project owner. */
  checked: boolean;
  headers: (number | string)[][];
  printed: Record<string, string>;
  editable: number[];
  adc1: number[];
  adc2: number[];
  touch: number[];
  dac: number[];
  inputOnly: number[];
  noDigital: number[];
  noPwm: number[];
  usb: number[];
  uart: number[];
  reserved: Record<string, string>;
  notes: Record<string, string>;
  /** FQBN options added when the board is connected through its native USB port. */
  usbOptions: string;
  /** Own picture of the board as a data URL, drawn instead of the general one. */
  picture?: string;
};

export const boardPins = data as unknown as Record<string, BoardPins>;

export const modes = {
  input: "Digitaler Eingang",
  pullup: "Eingang mit Pull-up",
  output: "Digitaler Ausgang",
  analog: "Analoger Eingang",
  pwm: "PWM-Ausgang",
  dac: "DAC-Ausgang (echte Spannung)",
  touch: "Touch-Eingang",
} as const;
export type Mode = keyof typeof modes;
export type PinAssignment = { mode: Mode; name: string };
export type Pins = Record<number, PinAssignment>;
export type Direction = "input" | "output";

export const filters = [
  ["analog", "Analog"], ["digital", "Digital"], ["touch", "Touch"], ["pwm", "PWM"], ["dac", "DAC"],
  ["usb", "USB"], ["uart", "UART"], ["3V3", "3,3 V"], ["5V", "5 V"], ["GND", "Ground"],
] as const;
export type Capability = typeof filters[number][0];

export function layoutFor(board: string): BoardPins | undefined {
  return Object.hasOwn(boardPins, board) ? boardPins[board] : undefined;
}

export function pinSupports(layout: BoardPins, pin: string | number, capability: Capability) {
  if (typeof pin === "string") return (pin === "VUSB" || pin === "VIN" ? "5V" : pin) === capability;
  switch (capability) {
    case "analog": return layout.adc1.includes(pin) || layout.adc2.includes(pin);
    case "touch": return layout.touch.includes(pin);
    case "dac": return layout.dac.includes(pin);
    case "digital": return !layout.noDigital.includes(pin);
    case "pwm": return !layout.noPwm.includes(pin);
    case "usb": return layout.usb.includes(pin);
    case "uart": return layout.uart.includes(pin);
    default: return false;
  }
}

export function editable(layout: BoardPins, pin: number) {
  return layout.editable.includes(pin);
}

/** What the boot-configuration pins of a chip need while it starts. */
const strapping: Record<string, Record<number, string>> = {
  "ESP32-S3": {
    0: "Boot-Pin. Muss beim Einschalten HIGH sein, LOW startet den Download-Modus.",
    3: "Strapping-Pin. Wählt beim Einschalten die JTAG-Quelle, beim Start am besten unbeschaltet lassen.",
    45: "Strapping-Pin für die Flash-Spannung. Muss beim Einschalten LOW sein.",
    46: "Strapping-Pin. Muss beim Einschalten LOW sein.",
  },
};
const cautions: [RegExp, string][] = [
  [/^Boot$/, "Boot-Pin. Muss beim Einschalten HIGH sein, LOW startet den Download-Modus."],
  [/^Boot-Konfiguration/, "Strapping-Pin. Sein Pegel beim Einschalten bestimmt den Startmodus."],
  [/UART|Serielle/, "Serielle Schnittstelle. Der Pin sendet beim Start Meldungen und wird für Upload und Monitor über UART gebraucht."],
  [/JTAG/, "Debug-Anschluss (JTAG). Nur frei, solange kein Debugger angeschlossen ist."],
  [/LED/, "Mit der eingebauten LED verbunden."],
];

/**
 * Why a pin needs care, e.g. a level it must have while booting.
 * Undefined for pins that always work and for pins that can never be used (USB, flash, PSRAM).
 */
export function pinCaution(layout: BoardPins, gpio: number): string | undefined {
  if (editable(layout, gpio)) {
    const note = layout.notes[gpio];
    return note && /Strapping|UART/.test(note) ? note : undefined;
  }
  const reason = layout.reserved[gpio];
  if (!reason || !layout.headers.flat().includes(gpio)) return undefined;
  if (layout.usb.includes(gpio) || layout.noDigital.includes(gpio) || /USB|Flash|PSRAM/.test(reason)) return undefined;
  return strapping[layout.chip]?.[gpio] ?? cautions.find(([pattern]) => pattern.test(reason))?.[1] ?? reason;
}

/** Whether a pin can be assigned: with `safeOnly` only the pins that work without any care. */
export function assignable(layout: BoardPins, gpio: number, safeOnly: boolean) {
  const caution = pinCaution(layout, gpio) !== undefined;
  return safeOnly ? editable(layout, gpio) && !caution : editable(layout, gpio) || caution;
}

/** Modes offered for a pin, grouped by direction. */
export function modeChoices(layout: BoardPins, gpio: number): Record<Direction, [Mode, string][]> {
  const inputOnly = layout.inputOnly.includes(gpio);
  return {
    input: [
      ["input", "Digital"],
      ...(pinSupports(layout, gpio, "analog") ? [["analog", "Analog"] as [Mode, string]] : []),
      ...(!inputOnly ? [["pullup", "Digital mit Pull-up"] as [Mode, string]] : []),
      ...(pinSupports(layout, gpio, "touch") ? [["touch", "Touch"] as [Mode, string]] : []),
    ],
    output: inputOnly ? [] : [
      ["output", "Digital"],
      ...(pinSupports(layout, gpio, "pwm") ? [["pwm", "PWM / Analog"] as [Mode, string]] : []),
      ...(pinSupports(layout, gpio, "dac") ? [["dac", "DAC 0–255"] as [Mode, string]] : []),
    ],
  };
}

export function modeAllowed(layout: BoardPins, gpio: number, mode: Mode) {
  return assignable(layout, gpio, false) && [...modeChoices(layout, gpio).input, ...modeChoices(layout, gpio).output]
    .some(([choice]) => choice === mode);
}

export function pinLabel(layout: BoardPins, pin: number | string) {
  if (typeof pin === "string") return pin;
  const printed = layout.printed[pin];
  return printed ? `${printed} · GPIO ${pin}` : `GPIO ${pin}`;
}

/** Generates the marked C++ block for the assigned pins. */
export function pinCode(pins: Pins, board: string): { text: string; error?: string; warnings: string[] } {
  const entries = Object.entries(pins);
  const warnings: string[] = [];
  if (!entries.length) return { text: "", warnings };
  const layout = layoutFor(board);
  if (!layout) return { text: "", error: "Für dieses Board gibt es keine Pinbelegung.", warnings };
  const names = new Set<string>();
  const declarations: string[] = [];
  const initialization: string[] = [];
  const helpers: string[] = [];
  for (const [key, pin] of entries) {
    const gpio = Number(key);
    if (!Object.hasOwn(modes, pin.mode) || !modeAllowed(layout, gpio, pin.mode)) {
      return { text: "", error: `GPIO ${key}: Dieser Modus ist für das Profil nicht freigegeben.`, warnings };
    }
    const name = pin.name.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || `GPIO_${key}`;
    if (names.has(name)) {
      return { text: "", error: `GPIO ${key}: Der erzeugte C++-Name ${name} ist bereits vergeben.`, warnings };
    }
    names.add(name);
    if (pin.mode === "analog" && layout.adc2.includes(gpio)) {
      warnings.push(`GPIO ${gpio} (${name}) nutzt ADC2. Solange WLAN oder ESP-NOW aktiv ist, liefert analogRead dort keine Werte. Nimm für Funkprojekte einen ADC1-Pin.`);
    }
    const note = layout.notes[gpio] ?? pinCaution(layout, gpio);
    if (note) warnings.push(`GPIO ${gpio} (${name}): ${note}`);
    const constant = `CS_PIN_${name}`;
    declarations.push(`constexpr int ${constant} = ${gpio};`);
    if (pin.mode === "pwm") {
      initialization.push(`  if (ledcAttach(${constant}, 5000, 12)) ledcWrite(${constant}, 0);`);
      helpers.push(`inline void write_${name}(uint16_t duty) { ledcWrite(${constant}, duty > 4095 ? 4095 : duty); }`);
      continue;
    }
    if (pin.mode === "dac") {
      initialization.push(`  dacWrite(${constant}, 0);`);
      helpers.push(`inline void write_${name}(uint8_t value) { dacWrite(${constant}, value); }`);
      continue;
    }
    if (pin.mode === "touch") {
      helpers.push(`inline uint32_t read_${name}() { return touchRead(${constant}); }`);
      continue;
    }
    const mode = { input: "INPUT", pullup: "INPUT_PULLUP", output: "OUTPUT", analog: "INPUT" }[pin.mode];
    initialization.push(`  pinMode(${constant}, ${mode});`);
    if (pin.mode === "output") {
      initialization.push(`  digitalWrite(${constant}, LOW);`);
      helpers.push(`inline void write_${name}(bool high) { digitalWrite(${constant}, high ? HIGH : LOW); }`);
    } else if (pin.mode === "analog") {
      helpers.push(`inline int read_${name}() { return analogRead(${constant}); }`);
    } else {
      helpers.push(`inline bool read_${name}() { return digitalRead(${constant}) == HIGH; }`);
    }
  }
  return {
    text: ["#include <Arduino.h>", "", "namespace core_studio_pins {", ...declarations, "",
      "inline void configurePins() {", ...initialization, "}", "", ...helpers, "}", ""].join("\n"),
    warnings,
  };
}
