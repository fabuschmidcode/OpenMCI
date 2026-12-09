# Mitmachen

Fehlerberichte, Boards und Code sind willkommen. Deutsch und Englisch sind beide in Ordnung.

## Einrichten

Du brauchst Windows, [Node.js 24](https://nodejs.org), [Rust](https://rustup.rs), die Microsoft C++ Build Tools und WebView2 ([Anleitung von Tauri](https://v2.tauri.app/start/prerequisites/)).

```powershell
npm ci
npm run setup
npm run build
npm run check
```

Meldet PowerShell, dass Skripte gesperrt sind, schreib `npm.cmd` statt `npm`.

`npm run setup` lädt das Arduino CLI nach `.toolchain/cli` und prüft seine Prüfsumme. `npm run build` muss vor dem ersten `npm run check` laufen, weil der Rust-Teil die gebaute Oberfläche erwartet.

## Entwickeln

- `npm run dev` zeigt die Oberfläche mit Beispieldaten im Browser, ganz ohne Hardware.
- `npm run tauri -- dev` startet die echte App.
- `npm run check` führt alle Prüfungen aus. GitHub führt dieselben bei jedem Pull Request aus.

## Pull Requests

1. Bei grösseren Änderungen zuerst ein Issue eröffnen.
2. Pro Pull Request ein Thema, neue Logik mit Test.
3. `npm run check` muss ohne Fehler durchlaufen.
4. Schreib dazu, was du geprüft hast und was nicht, vor allem an echter Hardware.

Die Projektleitung entscheidet, was aufgenommen wird.

## Grundsätze

- Kein Konto, keine Telemetrie und kein Netzzugriff ohne Auslöser des Benutzers.
- Bestehender Benutzercode wird nie ungefragt überschrieben.
- Vor jedem Flashen wird bestätigt.

Mehr dazu in der [Zielarchitektur](docs/TARGET_ARCHITECTURE.md) und der [Roadmap](docs/ROADMAP.md).

## Lizenz deiner Beiträge

Mit einem Pull Request stellst du deinen Beitrag unter die GNU General Public License, Version 3 oder später ([GPL-3.0-or-later](LICENSE)).
