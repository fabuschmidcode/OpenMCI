// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "./i18n.ts";

// Every keyboard shortcut in one place: buttons name theirs in the tooltip, the settings list them all.

/** Shortcuts that belong to a button. */
export const buttonKeys = {
  compile: "Ctrl+R", upload: "Ctrl+U", save: "Ctrl+S", monitor: "Ctrl+Shift+M", search: "Ctrl+Shift+F", connection: "Ctrl+B", panel: "Ctrl+J",
  undo: "Ctrl+Z", redo: "Ctrl+Y", format: "Shift+Alt+F", stopControl: "Esc",
};

/** Tooltip of a button: its text with the shortcut behind it. */
export const withKeys = (text: string, id: keyof typeof buttonKeys) => `${text} (${buttonKeys[id]})`;

/** All shortcuts for the settings: heading, then keys and what they do. */
export const shortcutGroups = (): [string, [string, string][]][] => [
  [t("Überall"), [
    [buttonKeys.compile, t("Kompilieren")],
    [buttonKeys.upload, t("Kompilieren und hochladen")],
    [buttonKeys.save, t("Speichern")],
    [buttonKeys.monitor, t("Serieller Monitor")],
    [buttonKeys.search, t("Im ganzen Projekt suchen")],
    [buttonKeys.connection, t("Verbindung ein-/ausblenden")],
    [buttonKeys.panel, t("Unteres Feld ein-/ausklappen")],
  ]],
  [t("Im Code-Editor"), [
    [buttonKeys.undo, t("Rückgängig")],
    [buttonKeys.redo, t("Wiederholen")],
    ["Ctrl+F", t("In der Datei suchen und ersetzen")],
    ["Ctrl+Space", t("Vorschläge öffnen")],
    ["Ctrl+/", t("Zeile ein-/auskommentieren")],
    ["Ctrl+D", t("Nächste gleiche Stelle mit auswählen")],
    ["Alt+↑ / ↓", t("Zeile verschieben")],
    ["Shift+Alt+↑ / ↓", t("Zeile verdoppeln")],
    ["Ctrl+Shift+K", t("Zeile löschen")],
    ["Tab / Shift+Tab", t("Einrücken und ausrücken")],
  ]],
  [t("Mit Schreibhilfe"), [
    [buttonKeys.format, t("Code ordnen")],
    ["F12", t("Zur Definition springen (auch Ctrl+Klick)")],
    ["F2", t("Umbenennen")],
  ]],
  [t("Live-Pins"), [
    [buttonKeys.stopControl, t("Steuerung beenden")],
  ]],
];
