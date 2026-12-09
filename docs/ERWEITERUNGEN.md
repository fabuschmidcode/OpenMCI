# Erweiterungen

Eine Erweiterung ist eine JSON-Datei mit Vorlagen und Boards. Sie enthält nur Daten. OpenMCI führt daraus nie Programme aus. Auf der Seite «Erweiterungen» fügst du sie mit «Datei hinzufügen» hinzu; die Kopie liegt in `%LOCALAPPDATA%\ch.corestudio.desktop\Erweiterungen`.

Deine eigenen Vorlagen und Boards stehen dort in `eigene.json` im selben Format. Du kannst die Datei weitergeben, wenn du darin zuerst den Namen änderst.

## Aufbau (Schnittstelle 1)

```json
{
  "apiVersion": 1,
  "name": "Meine Sammlung",
  "version": "1.0",
  "description": "Kurzer Text für die Liste",
  "permissions": ["templates"],
  "templates": [
    {
      "name": "Blinken",
      "description": "Erscheint bei «Neuer Sketch»",
      "source": "void setup() {\n  pinMode(2, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(2, !digitalRead(2));\n  delay(500);\n}\n"
    }
  ]
}
```

| Feld | Bedeutung |
|---|---|
| `apiVersion` | Muss `1` sein. Bei einer anderen Zahl lehnt OpenMCI die Datei ab. |
| `permissions` | Was die Datei mitbringen darf: `templates`, `boards`. Inhalt ohne passende Berechtigung wird abgelehnt. |
| `templates[].generator` | Freiwillig: Schnittstellen und Tasks, wie im Feld `generator` von `core-studio.json`. |
| `boards[].id` | Beginnt mit `eigen-`, damit kein mitgeliefertes Board ersetzt wird. |
| `boards[].fqbn` | Kennung des Arduino-Boards, z. B. `esp32:esp32:esp32s3`. |
| `boards[].pins` | Wie ein Eintrag in `src/board-pins.json`, dazu freiwillig `picture` (SVG als `data:image/svg+xml;base64,…`). |

Unbekannte Felder sind ein Fehler. Eine Datei darf höchstens 2 MB gross sein. Gleicher Name heisst gleiche Erweiterung: Die neue Datei ersetzt die alte.

Ein Board legst du einfacher auf der Seite «Erweiterungen» unter «Eigenes Board» an. OpenMCI übernimmt dabei die Fähigkeiten der Pins vom gewählten Chip. Solche Boards gelten als ungeprüft.
