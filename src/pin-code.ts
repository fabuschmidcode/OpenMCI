// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { cppLanguage } from "@codemirror/lang-cpp";

const begin = "// OpenMCI: Pins Anfang";
const end = "// OpenMCI: Pins Ende";
const setupCall = "  core_studio_pins::configurePins(); // OpenMCI: Pin-Setup";
/** Sketches from before the app was renamed carry the old name in these lines. */
const renamed = (line: string) => line.replace(/\/\/ Core Studio: (?=(Pins Anfang|Pins Ende|Pin-Setup)\s*$)/, "// OpenMCI: ");

/** Position right after the opening brace of a function in the sketch, e.g. setup(). */
export function functionStart(body: string, name: string): number {
  const positions: number[] = [];
  for (const func of cppLanguage.parser.parse(body).topNode.getChildren("FunctionDefinition")) {
    const identifier = func.getChild("FunctionDeclarator")?.getChild("Identifier");
    const opening = func.getChild("CompoundStatement")?.getChild("{");
    if (identifier && opening && body.slice(identifier.from, identifier.to) === name) positions.push(opening.to);
  }
  if (positions.length !== 1) throw new Error(`Im Hauptsketch muss genau eine ${name}()-Funktion vorhanden sein.`);
  return positions[0];
}

export function hasPinDesign(source: string) {
  return source.replace(/^\uFEFF/, "").split(/\r?\n/).map(renamed).includes(begin);
}

export function applyPinDesign(source: string, generated: string) {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const hasBom = source.startsWith("\uFEFF");
  const lines = (hasBom ? source.slice(1) : source).split(newline).map(renamed);
  const first = lines.indexOf(begin);
  const last = lines.indexOf(end);
  if ((first < 0) !== (last < 0) || (first >= 0 && (
    last <= first || lines.lastIndexOf(begin) !== first || lines.lastIndexOf(end) !== last
  ))) throw new Error("Der markierte Pin-Code ist unvollständig oder mehrfach vorhanden.");
  if (first >= 0) lines.splice(first, last - first + 1);
  let body = lines.filter(line => line.trim() !== setupCall.trim()).join(newline);
  if (generated) {
    const position = functionStart(body, "setup");
    const rest = body.slice(position);
    body = body.slice(0, position) + newline + setupCall + (rest.startsWith(newline) ? "" : newline) + rest;
    body = [begin, generated.trimEnd().replace(/\n/g, newline), end, body].join(newline);
  }
  return (hasBom ? "\uFEFF" : "") + body;
}
