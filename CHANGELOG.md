# Änderungen

Ausführlich im [Entwicklungsstatus](docs/DEVELOPMENT_STATUS.md).

## 0.7.0

- Serieller Monitor: Befehle senden (Enter, wählbares Zeilenende, frühere Befehle mit Pfeil nach oben), automatisch scrollen ein/aus, Uhrzeit mit Millisekunden, mehr Baudraten. Text ohne Zeilenende erscheint jetzt auch.
- Boards mit zwei USB-Ports erscheinen als Paar mit den Rollen «Serieller Monitor» und «Flashen». Ein Klick wählt den passenden Port.
- Die Umgebungsvariablen beginnen jetzt mit `OPENMCI_` statt `CORE_STUDIO_`.
- Ordner oder Sketch beim Start öffnen: `OpenMCI.exe "<Ordner oder Datei>"` öffnet den Sketch. Läuft OpenMCI schon, öffnet das offene Fenster ihn und kommt nach vorne. Nichts wird übersetzt oder geflasht.
- Boards mit zwei USB-Ports (z. B. Waveshare ESP32-S3): OpenMCI wählt beim Registrieren den direkten Anschluss des ESP-Chips statt des USB-Wandlers. Neuer Knopf «Echten Chip identifizieren».
- Schnittstelle für Claude Code: Claude kann im offenen Fenster Sketches anlegen, schreiben, kompilieren und simulieren. Ab Werk ausgeschaltet.
- FreeRTOS-Erkennung: Tasks, die eine Hilfsfunktion wie `starte(task, name, …)` startet, erscheinen jetzt einzeln als Blöcke.
- Pins aus dem Code: Der Pin-Designer zeigt von selbst, welche Pins ein Sketch als Eingang, Ausgang usw. benutzt. Ein Klick übernimmt sie in die Pinbelegung. Claude Code trägt sie mit `set_pins` selbst ein.
- Rückfragen wie «Löschen?» erscheinen in einem eigenen Dialog im Stil von OpenMCI statt im Windows-Fenster.
- Projekte: Der ESP lässt sich direkt auf der Sketch-Karte zuordnen. Vergleich und «Alle Sketches auf einmal» sind einklappbar.
- Neuer Name: Die App heisst jetzt OpenMCI, vorher Core Studio. Auch die Programmdatei heisst jetzt `OpenMCI.exe` statt `core-studio.exe`; das Update entfernt die alte Datei. Wer OpenMCI in Claude Code eingetragen hat, muss den Pfad dort anpassen.
- Simulator: ESP32-, ESP32-S3- und ESP32-C3-Programme laufen ohne Board.
- FreeRTOS: Tasks in eigenen Blöcken programmieren, ihre Abfolge als Baukasten zusammenstellen und den Gesamtcode ansehen.
- FreeRTOS-Erkennung: Fertige FreeRTOS-Programme (Arduino und ESP-IDF) erscheinen beim Öffnen von selbst als Blöcke, mit Abfolge und Verbindungen.
- Schreibhilfe: Vorschläge, Fehler beim Tippen, Sprung zur Definition, Umbenennen und Ordnen.
- Bauteile: 16 gängige Bauteile mit Verkabelung und einfachen Befehlen.
- Update über WLAN für ESP32-Boards.
- ESP-IDF-Projekte anlegen und bauen.
- Konfiguration: Build-Profile, Schnittstellen, Tasks und ESP-NOW.
- Builds, Git, Plotter, Vorlagen, Erweiterungen und eigene Boards.
- Das untere Feld lässt sich in ein eigenes Fenster legen, zum Beispiel auf einen zweiten Bildschirm.
- Die ganze Oberfläche gibt es auf Deutsch und Englisch.
- Live-Pins: UART, I2C, SPI und CAN per Drag-and-drop auf Pins legen und Daten live lesen.
- Lizenz GPL-3.0-or-later, Fenster «Über OpenMCI», Beitragsregeln und automatische Prüfung für GitHub.

## 0.6.2

- Bereits registrierte Boards werden an USB-Identität oder Basis-MAC wiedererkannt.

## 0.6.1

- «Meine Geräte» zeigt den aktuellen COM-Port verbundener Boards.
- Übersicht der Bibliotheks-Header im Editor.

## 0.6.0

- Einklappbare Seitenleiste.
- Passende Bibliotheken werden bei neuen Includes erkannt.

## 0.5.1

- Werkzeugversionen lassen sich pro Projekt festlegen.

## 0.5.0

- Erster Stand als lokale Windows-App.
