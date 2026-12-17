// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Builds a device label as SVG for Brother P-touch tapes (180 dpi).
// Pure logic: no DOM, so it can be tested with node:test.

export const tapes = [6, 9, 12, 18, 24] as const;
export type TapeWidth = typeof tapes[number];

/** Printable height in pixels at 180 dpi for each tape width. */
export const printableHeight: Record<TapeWidth, number> = { 6: 32, 9: 50, 12: 70, 18: 112, 24: 128 };

export const dpi = 180;
export const minLength = 10;
export const maxLength = 300;
/** Longest label in mm that still fits on a board: small boards 20 mm, long ones 45 mm. */
export function boardLength(style: "compact" | "devkit" | undefined) {
  return style === "compact" ? 20 : style === "devkit" ? 45 : 0;
}

export type LabelInput = { name: string; id: string; role: string; mac: string; short?: string };
/** `shortOnly` prints nothing but the short code, if the device has one. */
export type LabelFields = { role: boolean; id: boolean; mac: boolean; shortOnly?: boolean };
export type Label = { svg: string; width: number; height: number; lines: string[] };

const maxName = 24;
const maxLine = 40;
const padding = 6;
/** Average glyph width relative to the font size for a bold sans-serif font. */
const glyph = 0.62;
/** Smallest readable font size in pixels (about 1.7 mm). Longer lines are cut instead of shrunk further. */
const minFont = 12;

export function truncate(text: string, max: number) {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Last three bytes of a MAC address, e.g. "AA:BB:CC:DD:EE:FF" -> "DD:EE:FF". */
export function shortMac(mac: string) {
  const bytes = mac.toUpperCase().replace(/[^0-9A-F]/g, "").match(/../g);
  return bytes && bytes.length === 6 ? bytes.slice(3).join(":") : "";
}

function escape(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * @param length longest allowed label in mm; 0 lets the text decide.
 */
export function buildLabel(input: LabelInput, tape: TapeWidth, fields: LabelFields, length = 0): Label {
  const height = printableHeight[tape];
  const code = fields.shortOnly ? (input.short ?? "").trim().slice(0, 4) : "";
  const name = code || truncate(input.name || input.id || "ESP", maxName);
  const details = code ? [] : [
    fields.role && input.role.trim() ? truncate(input.role, maxLine) : "",
    [fields.id && input.id.trim() ? `ID ${input.id.trim()}` : "", fields.mac && shortMac(input.mac) ? `MAC …${shortMac(input.mac)}` : ""]
      .filter(Boolean).join(" · "),
  ].filter(Boolean);
  // Narrow tapes only fit the name and one detail line.
  const shown = tape === 6 ? [] : tape === 9 ? details.slice(0, 1) : details;
  const weights = [1.7, ...shown.map(() => 1)];
  const usable = height - 2 * padding;
  const unit = usable / weights.reduce((sum, weight) => sum + weight, 0);
  const sizes = weights.map(weight => Math.floor(unit * weight * 0.86));
  const lines = [name, ...shown];
  const limit = length > 0 ? Math.round(length / 25.4 * dpi) : 0;
  if (limit) {
    // Shrink each line to the allowed length; below the readable size the text is cut instead.
    const room = Math.max(limit - 2 * padding, minFont);
    lines.forEach((line, index) => {
      const fitting = Math.floor(room / (line.length * glyph));
      if (fitting >= sizes[index]) return;
      sizes[index] = Math.max(fitting, Math.min(minFont, sizes[index]));
      lines[index] = truncate(line, Math.max(2, Math.floor(room / (sizes[index] * glyph))));
    });
  }
  const natural = Math.ceil(2 * padding + Math.max(...lines.map((line, index) => line.length * sizes[index] * glyph)));
  const width = limit ? Math.min(natural, limit) : natural;
  let y = padding;
  const texts = lines.map((line, index) => {
    const step = unit * weights[index];
    y += step;
    const baseline = Math.round(y - step * 0.22);
    return `<text x="${padding}" y="${baseline}" font-size="${sizes[index]}" font-weight="${index === 0 ? 700 : 500}">${escape(line)}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="100%" height="100%" fill="#fff"/>` +
    `<g font-family="Arial, Helvetica, sans-serif" fill="#000">${texts.join("")}</g></svg>`;
  return { svg, width, height, lines };
}
