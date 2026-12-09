// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Technical documentation of a project as Markdown, made from what OpenMCI knows about it.
import { modes } from "./board-pins.ts";
import { interfaceInfo, readGenerator, resourceLabels, taskLabels } from "./generator.ts";
import { partTypes } from "./parts.ts";
import { pinsFor, type ProjectSettings } from "./project.ts";

export type DocSketch = {
  name: string; board: string; device?: { name: string; id: string; chip?: string; stationMac: string };
  settings: ProjectSettings;
  build?: { date: Date; profile: string; platform: string };
};
/** Names of registered devices by uid. */
export type DocDevices = Record<string, string>;

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ") || "—";
function table(head: string[], rows: string[][]) {
  return rows.length ? [`| ${head.join(" | ")} |`, `|${head.map(() => "---|").join("")}`, ...rows.map(row => `| ${row.map(cell).join(" | ")} |`), ""] : [];
}
const section = (title: string, lines: string[]) => lines.length ? [`### ${title}`, "", ...lines] : [];

export function projectDoc(name: string, sketches: DocSketch[], devices: DocDevices): string {
  const lines = [`# ${name}`, "", "Von OpenMCI erzeugte Übersicht.", "",
    ...table(["Sketch", "Board", "Gerät", "MAC (WLAN)"], sketches.map(sketch => [sketch.name, sketch.board, sketch.device ? `${sketch.device.name} (${sketch.device.id})` : "", sketch.device?.stationMac ?? ""]))];
  for (const { name, board, settings, build } of sketches) {
    const generator = readGenerator(settings.generator);
    lines.push(`## ${name}`, "", ...[
      `- Board: ${board}`,
      ...settings.framework === "esp-idf" ? [`- Framework: ESP-IDF ${settings.idfVersion ?? ""} (${settings.idfChip ?? "Chip nicht gewählt"})`] : [],
      ...settings.activeProfile ? [`- Build-Profil: ${settings.activeProfile}`] : [],
      ...Object.entries(settings.boardOptions?.[settings.board] ?? {}).map(([option, value]) => `- ${option}: ${value}`),
      ...build ? [`- Letzter Build: ${build.date.toLocaleString("de-CH")}${build.platform ? `, Boardpaket ${build.platform}` : ""}${build.profile ? `, Profil ${build.profile}` : ""}`] : [],
    ], "");
    lines.push(
      ...section("Pins", table(["GPIO", "Name", "Verwendung"], Object.entries(pinsFor(settings, settings.board)).map(([gpio, pin]) => [gpio, pin.name, modes[pin.mode] ?? pin.mode]))),
      ...section("Schnittstellen", table(["Name", "Art", "Pins", "Geschwindigkeit"], generator.interfaces.map(entry => [entry.name, interfaceInfo[entry.kind]?.label ?? entry.kind,
        Object.entries(entry.pins).map(([signal, gpio]) => `${signal.toUpperCase()} = ${gpio}`).join(", "), `${entry.speed} ${interfaceInfo[entry.kind]?.unit ?? ""}`]))),
      ...section("Tasks", table(["Name", "Art", "Zyklus", "Priorität", "Stack", "Kern"], generator.tasks.map(task => [task.name, taskLabels[task.kind] ?? task.kind, task.kind === "cyclic" ? `${task.period} ms` : "", `${task.priority}`, `${task.stack} B`, task.core < 0 ? "egal" : `${task.core}`]))),
      ...section("Ressourcen", table(["Name", "Art", "Inhalt"], generator.resources.map(resource => [resource.name, resourceLabels[resource.kind] ?? resource.kind, resource.kind === "queue" ? `${resource.length} × ${resource.type}` : ""]))),
      ...section("Bauteile", table(["Name", "Bauteil", "Pins"], generator.parts.map(part => [part.name, partTypes[part.type].name,
        partTypes[part.type].signals.map(signal => `${signal.label} = ${part.pins[signal.key] ?? "?"}`).join(", ")]))),
      ...section("ESP-NOW", generator.peers.length ? [...generator.peers.map(uid => `- ${devices[uid] ?? "Unbekanntes Gerät"}`), ""] : []),
      ...section("Feste Versionen", [...Object.entries(settings.arduinoTools).map(([core, tools]) => `- ${core}: Boardpaket ${tools.core}, Arduino CLI ${tools.cli}`),
        ...Object.entries(settings.libraries ?? {}).map(([library, version]) => `- ${library} ${version}`)].flatMap((line, index, all) => index === all.length - 1 ? [line, ""] : [line])),
    );
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
