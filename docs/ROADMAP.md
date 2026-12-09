# Entwicklungsroadmap

Der [Soll-Ist-Abgleich](GAP_ANALYSIS.md) ist die Basis. Die vorhandene Tauri-App, Arduino-Builds, Projektordner, Geräteverwaltung und Live-Ansicht bleiben Ausgangspunkt. Massgeblich für den Umfang ist die [Zielarchitektur](TARGET_ARCHITECTURE.md).

## P0 · Daten, Firmware und Werkzeugkette

| Paket | Umfang | Abnahme |
|---|---|---|
| P0.1 | Projekt-JSON beim Speichern vor Verlust unbekannter Felder auf oberster Ebene schützen. Versionsprüfung und vorhandene Dateistruktur beibehalten. CS-10 | Altprojekt lädt. Speichern erhält unbekannte Root-Daten. Fremdänderungen werden abgewiesen. |
| P0.2 | Reguläre Arduino-Builds als abgeschlossene Artefaktsätze mit Hashes und Herkunft registrieren. Das aktuell verfügbare Ergebnis und den Quellstand verknüpfen. CS-12, CS-34 | Erfolgreicher Build auffindbar. Fehlgeschlagener Build erscheint nie als gültig. Fehlende und veränderte Dateien werden erkannt. |
| P0.3 | Letzten bestätigten Upload je eindeutiger Geräteidentität festhalten. Vor Live-Test verfügbare Rückkehr prüfen. Beim Beenden «Nichts tun», «Letzte Firmware wiederherstellen» und «Aktuellen Sketch bauen und laden» anbieten. CS-12, CS-21, CS-25, CS-37 | Abbruch, fehlendes Abbild, zwei gleiche Boards und COM-Wechsel testen. Upload und Rückkehr auf XIAO und Waveshare messen. |
| P0.4 | USB-Neuanschlüsse erkennen und Registrierung anbieten. Resetfähige Geräteabfragen ausdrücklich bestätigen. USB-/Offline-Testmatrix pflegen. CS-02, CS-21, CS-22, CS-25, CS-47, CS-48 | Windows-Tests für zwei Geräte, Portwechsel, Abziehen und Anschluss ohne Seriennummer. Kontrollierter Offline-Test und Netzwerkmessung. |
| P0.5 | Arduino-Werkzeugaufrufe hinter eine kleine Framework-Schnittstelle legen, Werkzeuge pro Ziel fixieren und ESP-IDF als eigenständigen Adapter ergänzen. CS-01, CS-04, CS-14 | Bestehende ESP32/AVR-Builds unverändert. Separater IDF-Build und USB-Test. Zwei Werkzeugversionen parallel. |
| P0.6 | Optionales offenes Projektmanifest mit mehreren Firmware-Zielen und später mehreren Projektsitzungen. Vor Einführung einer inkompatiblen Änderung Projektinhaber einbeziehen. CS-05, CS-08, CS-09, CS-10 | Bestehender Sketch bleibt ohne Migration nutzbar. Zwei unabhängige Ziele und Projekte behalten Dateien, Pins und Dirty-State. |
| P0.7 | Lokalen Bibliotheksimport mit zentralem, versioniertem Speicher, Header-Zuordnung und projektbezogener Auflösung ergänzen. CS-13, CS-33 | Verschiedene Versionen parallel und offline bauen. Mehrdeutige Treffer auswählen. Updates ändern alte Builds nicht stillschweigend. |
| P0.8 | Boarddaten versionieren und technische Fähigkeiten für UI und Rust aus einer Definition beziehen. Sprachdienst für zusätzliche C/C++-Dateien, Projekt-Suche, Navigation, Typdiagnosen und Formatierung vorbereiten. CS-16, CS-20, CS-33 | Board-Editor und Testfirmware werten dieselben geprüften Fähigkeiten aus. Fehler und Symbole über mehrere Dateien auffindbar. |

## P1 · Hardwarekonfiguration und Diagnose

| Paket | Umfang | Abnahme |
|---|---|---|
| P1.1 | SVG-Import und Pin-Mapping. Boardregeln für ADC, PWM, DAC, Reservierungen und Schnittstellenkonflikte ergänzen. CS-16 bis CS-20 | Referenzboards und benutzerdefiniertes Modell validiert. Ungültige Modi gesperrt und Warnungen anhand Board-Daten geprüft. |
| P1.2 | Generator-Ausgabe in eigene Dateien überführen. Bestehenden markierten Code nur kontrolliert übernehmen. I2C, SPI, UART und CAN/TWAI optional ergänzen. CS-15, CS-24 | Manuelle und generierte Varianten bauen. Alte Projektdateien bleiben beim Öffnen unverändert. |
| P1.3 | FreeRTOS- und zyklische Vorlagen. Danach Tasks, Ressourcen und Variablenübersicht mit eigener Konfiguration. CS-06, CS-26 bis CS-29 | Drei Task-Typen und typische Ressourcen auf dem Board prüfen. Manuell deklarierte Variablen anzeigen. |
| P1.4 | Live-I/O-Farbstatus, tatsächliche Auflösung und DAC pro Board ergänzen. Optionale Diagnose-Runtime und danach zeitbegrenztes, sichtbar aktives Forcing. CS-36, CS-37 | Build mit und ohne Runtime vergleichen. Referenz-PWM, unterstütztes DAC und Rückfallzustände messen. |

## P2 bis P4 · Professionelle Funktionen und Erweiterungen

| Paket | Umfang | Abnahme |
|---|---|---|
| P2.1 | Build-Profile, Optimierungsoptionen, Flags, Ressourcenlimit für parallele Builds, Clean Build und Flash/RAM-, Partitions-, Flash-/PSRAM-Ansichten. Journal und Artefaktansicht ausbauen. CS-12, CS-31 bis CS-35 | Zwei Profile und zwei Ziele parallel bauen. Artefakte und Speichernutzung eindeutig zuordnen. |
| P2.2 | Lokales Git mit Diff, Commit, Branch und Merge. Bewusst ausgelöste Push/Pull- und GitHub-Integration separat. CS-11 | Lokale Konfliktauflösung und keine Netzwerkaktion ohne Nutzerauslöser. |
| P2.3 | ESP-NOW-Beziehungen, FreeRTOS-Metriken, Signalrekorder/Plotter und Hardware-Debugger in getrennten Schritten. CS-23, CS-30, CS-39, CS-40 | Zwei ESP-NOW-Geräte, Trigger/CSV, Task-Metriken und JTAG-Sitzung je auf geeigneter Hardware prüfen. |
| P2.4 | Technische Projektdokumentation aus Projekt-, Geräte-, Pin-, Task- und Build-Daten erzeugen. CS-45 | Abhängigkeiten, Pins und Ziele reproduzierbar exportieren. Manuelle Ergänzungen bleiben erhalten. |
| P3.1 | Editor-Tabs, Suche/Refactoring, geteilte Ansichten, Terminal, speicherbare Layouts und Mehrmonitorbetrieb. Deutsch und Englisch schrittweise aus Textkatalogen. CS-09, CS-33, CS-41, CS-44 | Zwei Layouts und Sprachen über Neustart prüfen. Projektweite Aktionen starten im richtigen Projekt. |
| P3.2 | Vorlagen und dokumentierte Plugin-Schnittstelle mit Versionierung und kontrollierten Berechtigungen. Controller-/Tastatur-Zuordnung für Live-I/O separat nach P1.4. CS-37, CS-42, CS-43 | Lokale Vorlage, Beispielplugin und sichtbare, abbrechbare Live-Zuordnung prüfen. |
| P3.3 | Optionale signierte Release-Kanäle und manuelle Installation erhalten. CS-49 | Gültige Signaturen, Kanalwahl und manuelle Aktualisierung testen. |
| P4.1 | OTA, Komponenten-Konfigurator, grafische Programmierung und getrennte virtuelle Simulation. CS-07, CS-18, CS-25, CS-38 | Je Erweiterung reproduzierbarer Referenzablauf mit dokumentierten Grenzen. |
| P4.2 | Weitere Architekturen, MicroPython/Rust und Linux/macOS. CS-01, CS-02, CS-05 | Jede Kombination mit separat veröffentlichtem Unterstützungsumfang und Plattformtest. |
| P4.3 | Lizenzprüfung und Freigabeprozess, GPL-3.0-or-later, Community-Prozess und GitHub nach ausdrücklicher Freigabe. CS-46, CS-50 | Paket- und Beitragslizenzen geklärt. Veröffentlichter Stand enthält keine lokalen Arbeitsdaten. |

Pro Paket werden Ausgangsbefund, Tests, geprüfter Build, offene Hardwareprüfung und Git-Stand in [Entwicklungsstatus](DEVELOPMENT_STATUS.md) aktualisiert. Firmware- und Dateimigrationen brauchen jeweils einen dokumentierten Rückweg.
