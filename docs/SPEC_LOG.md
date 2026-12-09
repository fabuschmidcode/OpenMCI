# Ergänzungen zur Spezifikation

## Serieller Plotter · CS-40

Eine Plotter-Ansicht ergänzt den seriellen Monitor. Sie zeichnet Messwerte als Live-Kurven und verwendet dieselbe USB-Verbindung. Für die erste Version genügt ein dokumentiertes Zeilenformat mit einem oder mehreren numerischen Kanälen. Namen und Einheiten sind möglich. Textzeilen bleiben im Monitor sichtbar. Trigger, Aufzeichnung und CSV-Export gehören zu den späteren Ausbaustufen aus CS-40.

## Board-Builder · CS-16, CS-17, CS-20

- Leeres Board mit Rahmen, Breite und Höhe in Millimetern anlegen.
- Anschlüsse wie USB-C, USB-A oder Micro-USB auf der Zeichnung platzieren.
- Chip platzieren und mit einem Namen beschriften.
- Pins platzieren und ihre Beschriftung, GPIO-Nummer und Fähigkeiten festlegen. ADC, PWM und echter DAC sind getrennte Eigenschaften.
- Board als eigene Definition in die Bibliothek übernehmen. Zeichnung und technische Definition bleiben gemeinsam versionierbar.
- Der grafische Entwurf allein ergibt noch kein gültiges Flash-Profil. Ein Build braucht zusätzlich ein passendes Framework- und Boardprofil. Konfigurierbare Fähigkeiten müssen zu den tatsächlichen Hardwaregrenzen passen.

## Multiflash · CS-08, CS-25, CS-35

Ein eigener Modus neben dem normalen Projektablauf. Ziel ist, mit einem Ordner viele Programme auf viele ESPs gleichzeitig zu laden, z. B. zehn Programme auf zehn Boards.

- Eingabe ist ein Ordner oder ein ZIP mit je einem Unterordner pro Programm.
- OpenMCI erkennt die Unterordner und zeigt sie als Liste an.
- Pro Programm wählt der Benutzer Board und Port selbst. Es gibt keine automatische Portzuordnung.
- Alle gewählten Programme werden in einem Durchgang gebaut und geflasht. Jedes Programm zeigt seinen eigenen Fortschritt und sein eigenes Ergebnis.
- Voraussetzungen: abbrechbare Builds mit laufender Ausgabe und isolierte Build-Ordner pro Ziel (CS-35).

Plotter, Board-Builder und Multiflash sind vorgemerkt.
