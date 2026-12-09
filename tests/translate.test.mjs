// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import test from "node:test";
import assert from "node:assert/strict";
import { translator } from "../src/translate.ts";
import { pages } from "../src/english.ts";

const say = translator(pages);

test("a text of a page appears in English and keeps the spaces around it", () => {
  assert.equal(say("Speichern als … "), "Speichern als … ");
  assert.equal(say(" Gerät\n  speichern "), " Save device ");
  assert.equal(say("Noch keine Projekte"), "No projects yet");
});

test("changing parts stay, and names between « and » are never translated", () => {
  assert.equal(say("main.ino geöffnet"), "main.ino opened");
  assert.equal(say("Board «Daten» fehlt"), "Board «Daten» fehlt");
  assert.equal(say("«Daten» heisst jetzt «Programm»"), "«Daten» is now called «Programm»");
  assert.equal(say("Das Laden der Paketlisten ist fehlgeschlagen. Prüfe die Internetverbindung und versuche es erneut."), "Loading the package lists failed. Check the internet connection and try again.");
  assert.equal(say("Trage in «wlan_geheim.h» ein OTA_PASSWORT mit mindestens 8 Zeichen ein."), "Enter OTA_PASSWORT in «wlan_geheim.h», with at least 8 characters.");
});

test("numbers and units are left alone", () => {
  for (const text of ["3,3 V", "42", "…", "115200 Baud"]) assert.equal(say(text), text);
});

test("every English text uses only the parts its German text has", () => {
  for (const [german, english] of Object.entries(pages)) {
    const count = german.split("{}").length - 1;
    const used = english.match(/\{\d*\}/g) ?? [];
    const numbered = used.filter(part => part !== "{}");
    if (numbered.length) assert.ok(numbered.every(part => Number(part.slice(1, -1)) <= count) && numbered.length === used.length, german);
    else assert.equal(used.length, count, german);
  }
});
