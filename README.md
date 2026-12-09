# OpenMCI

**The microcontroller IDE, rethought.** For ESP32 and Arduino boards.

Lokale Windows-IDE für Arduino-C++ auf ESP32- und klassischen Arduino-Boards. «MCI» steht für *MicroController IDE*.

*A local Windows IDE for Arduino C++ on ESP32 and classic Arduino boards. The app speaks German and English (Settings → Language); the documentation is in German.*

![OpenMCI mit laufendem Simulator (Beispieldaten)](docs/bilder/openmci.png)

- **Schreiben:** Editor mit Vorschlägen, Fehlern schon beim Tippen, Sprung zur Definition und Umbenennen.
- **Hochladen:** kompilieren und per USB oder WLAN laden. OpenMCI erkennt registrierte Boards wieder.
- **Ausprobieren:** ESP32-Programme ohne Board im Simulator starten.
- **Bauteile:** aus 16 Bauteilen wählen, Verkabelung ansehen, einfache Befehle benutzen.
- **Pins planen:** Pins auf der Board-Grafik belegen und als Code übernehmen.
- **Live testen:** Ein- und Ausgänge am angeschlossenen Board ansehen und schalten.
- **Verwalten:** Projekte mit mehreren Boards, Versionen, Bibliotheken und Geräte.
- **Lokal:** kein Konto, keine Telemetrie.

Alle Funktionen stehen im [Handbuch](docs/HANDBUCH.md).

> **Frühe Version.** OpenMCI läuft nur unter Windows. Was geprüft ist und was nicht, steht im [Handbuch](docs/HANDBUCH.md#geprüfter-stand).

## Selbst bauen

Du brauchst [Node.js 24](https://nodejs.org), [Rust](https://rustup.rs), die Microsoft C++ Build Tools und WebView2 ([Anleitung von Tauri](https://v2.tauri.app/start/prerequisites/)).

```powershell
npm ci
npm run setup
npm run tauri -- build
```

`npm run setup` lädt das Arduino CLI. Danach startet ein Doppelklick auf `Start-OpenMCI.cmd` die App. Beim ersten Start hilft die Seite «Werkzeuge einrichten» mit den Boardpaketen.

Nur die Oberfläche ansehen, ohne Hardware: `npm run dev` und `http://localhost:5173` öffnen.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src` | Oberfläche (React, TypeScript) |
| `src-tauri` | Windows-App (Rust, Tauri) |
| `tests` | Tests der Oberfläche |
| `examples` | Beispiel-Sketch |
| `scripts` | Hilfsprogramme für die Entwicklung |
| `docs` | Handbuch, Architektur und Planung |

## Mehr

[Mitmachen](CONTRIBUTING.md) · [Änderungen](CHANGELOG.md) · [Sicherheit](SECURITY.md) · [Roadmap](docs/ROADMAP.md) · [Zielarchitektur](docs/TARGET_ARCHITECTURE.md) · [Entwicklungsstatus](docs/DEVELOPMENT_STATUS.md)

## Lizenz

Copyright (C) 2026 Fabian Schmid

OpenMCI ist freie Software unter der GNU General Public License, Version 3 oder später (`GPL-3.0-or-later`). Den vollständigen Text findest du in der Datei [LICENSE](LICENSE). OpenMCI wird ohne jegliche Gewährleistung geliefert.

Fremde Bibliotheken und Werkzeuge behalten ihre eigene Lizenz, siehe [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
