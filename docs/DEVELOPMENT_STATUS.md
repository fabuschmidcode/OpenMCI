# Entwicklungsstatus

## 30. November 2026

- **Ausgangsbasis.** OpenMCI 0.5.0 ist als lokale Windows-App gebaut. Der bisherige Projektbaum hatte noch keinen Git-Commit. Bestätigte Nutzerbeobachtungen sind automatische Portsuche, XIAO-Geräteabfrage und PWM-Ausgänge. Die vollständige Hardwarematrix steht aus.
- **Architekturabgleich.** Alle 50 Anforderungen sind mit Komponenten, Lücken, Risiken, Abhängigkeiten, Priorität und Abnahme im [Soll-Ist-Abgleich](GAP_ANALYSIS.md) erfasst. Die [Roadmap](ROADMAP.md) zieht Firmware-Sicherung und USB-Zielidentität vor.
- **P0.1.** OpenMCI erhält beim Speichern unbekannte Felder auf der obersten Ebene der vorhandenen Projekt-JSON. Auch externe Änderungen an diesen Feldern lösen den bestehenden Konfliktschutz aus. Das Dateiformat bleibt bei Version 1. Felder innerhalb einzelner Layouts oder Pins sind noch nicht Teil dieser Zusicherung.
- **Verifikation P0.1.** Elf Rust-Tests bestanden, darunter der neue Metadaten- und Konflikttest. TypeScript und der Windows-Debug-Build ohne Installer bestanden. Vier optionale Toolchain-Integrationstests und der Hardwaretest wurden in dieser Phase nicht ausgeführt.
- **P0.2.** Reguläre Arduino-Builds kompilieren eine lokale Kopie des Sketchordners. Bei Erfolg speichert OpenMCI die Quellen, verfügbare Firmware-, ELF- und MAP-Dateien, das Build-Protokoll und ein Manifest mit FQBN, Core-/Arduino-CLI-Version und SHA-256 je Artefakt. Der reguläre Upload verwendet den archivierten Build und prüft dessen Dateien und den Port. Fehlgeschlagene Kompilierungen erscheinen nicht im Archiv.
- **Verifikation P0.2.** Zwölf Rust-Tests, der Windows-Debug-Build und ein Integrationstest mit echten Arduino-Uno- und XIAO-Builds bestanden. Der Integrationstest prüfte auch, dass ein absichtlich fehlerhafter Sketch keinen Archiveintrag erzeugt. Flashen und Wiederherstellung am Board bleiben offen.
- **P0.3.** Erfolgreiche reguläre Uploads werden mit dem archivierten Build und der eindeutigen USB-Identität verknüpft. Vor dem Live-Flash meldet OpenMCI, ob ein geprüftes Abbild verfügbar ist. Der Dialog beim Verlassen der Live-Ansicht bietet «Nichts tun», «Letzte Firmware wiederherstellen» und «Aktuellen Sketch kompilieren und hochladen». Der Port wird für beide Flash-Aktionen anhand der USB-Identität erneut ermittelt. Alte Uploads ohne Eintrag und Geräte ohne eindeutige Seriennummer können diesem Ablauf nicht zugeordnet werden. Beim Schliessen des App-Fensters wird keine Firmware automatisch geladen.
- **Verifikation P0.3.** 13 Rust-Tests und der Windows-Debug-Build bestanden. Der lokale Integrationstest hat für echte Uno- und XIAO-Builds den Upload-Eintrag und das erneute Laden des gespeicherten Abbilds geprüft. Flash- und Wiederherstellungsvorgänge am Gerät bleiben ungeprüft.
- **P0.4.** Die Windows-App prüft USB-Seriell-Geräte im Hintergrund und aktualisiert nach zwei übereinstimmenden Portlisten das Registrierungsangebot. Laufende serielle Verbindungen und Vorgänge werden ausgenommen. Jede resetfähige MAC-Abfrage verlangt eine ausdrückliche Zustimmung. Portwechsel und die Wiederverwendung desselben COM-Ports werden in automatisierten Tests geprüft.
- **P0.5 begonnen.** Das Arduino-Modul bündelt CLI-Aufrufe für Builds, USB-Upload, Portsuche und Versionsabfragen. Firmware-Archiv und Live-Tests verwenden diese Schnittstelle direkt. Das Projektformat und die Arduino-Konfiguration bleiben unverändert.
- **Verifikation P0.5.** 13 Rust-Standardtests, zwei Tests zur USB-Port-Zuordnung, alle fünf lokalen Arduino-Integrationstests und der Windows-Debug-Build bestanden. Der USB-Integrationstest prüft die Ablehnung eines fehlenden Ports. Es wurde kein Board geflasht.
- **Testmeilenstein 0.5.1.** Die Arduino-CLI- und Boardpaket-Version lässt sich im Projekt pro Boardfamilie festlegen. Reguläre Builds prüfen jeweils die gespeicherte Bindung. Du kannst die Versionen bewusst aktualisieren oder freigeben. Frühere Projektdateien funktionieren ohne Ergänzung weiter.
- **Verifikation 0.5.1.** 14 Rust-Standardtests und reale Uno-/XIAO-Builds mit fixierten Versionen bestanden. Die absichtlich abweichende Versionsbindung stoppte den Build vor dem Kompilieren. Der Windows-Release-Build ohne Installer wurde gestartet und der Fenstertitel bestätigt. Am Board wurde nichts geflasht.
- **USB-Vorauswahl nach 0.5.1.** Hat genau einer von mehreren neuen Anschlüssen eine USB-Seriennummer, schlägt ihn der Assistent vor. Bei mehreren oder keinen Seriennummern bleibt die Entscheidung offen. Die Vorauswahl startet keine MAC-Abfrage. Die Auswahllogik ist automatisiert getestet.
- **Lokaler Teststand nach 0.5.1.** Projekte können mehrere Firmware-Ziele enthalten. Eine Version sichert den zuletzt gespeicherten Stand aller Ziele zusammen. Ein einzelnes Ziel nutzt weiterhin den regulären Arduino-Build und USB-Upload. Freie Pinprofile funktionieren für XIAO und Waveshare ohne offenen Sketch und lassen sich einem Sketch zuordnen. Die Bibliothekssuche arbeitet mit dem lokalen Arduino-Index. Die zentrale Installation benutzt Arduino CLI; parallele Bibliotheksversionen und Abhängigkeitsauflösung pro Projekt bleiben offen.
- **Prüfung des lokalen Teststands.** 16 Rust-Standardtests, drei USB-Logiktests und die Suche im echten lokalen Arduino-Index bestanden. Der Projekttest prüft Sender und Empfänger mit unterschiedlichen Boards, den Schutz bestehender Versionen und eine unabhängige Versionskopie. Nach der Rückkehr liefen die echten Uno- und XIAO-Builds erfolgreich. Der Windows-Testbuild wurde mit sichtbarem Reiter «Bibliotheken» gestartet. Bibliotheksdownload und Hardware-Upload stehen aus.
- **Teststand 0.6.0.** Eine einklappbare Seitenleiste gruppiert Projekt-, Bibliotheks-, Board-, Geräte- und USB-Aktionen. Der Code-Editor behält seinen Namen. Neue Includes lösen nach einer Eingabepause einen Hintergrundabgleich aus. Der Resolver bevorzugt eine zur Architektur passende Bibliothek, deren Name dem Headerstamm entspricht. Bei gleichwertigen Treffern bleibt die Wahl manuell. Manuelle Installation und Ordnerimport bleiben verfügbar. Der [Spec-Log](SPEC_LOG.md) hält Plotter und Board-Builder fest.
- **Verifikation 0.6.0.** 17 Rust-Standardtests, vier JavaScript-Tests und die Auflösung von ArduinoJson im echten lokalen Katalog bestanden. Windows-Release gebaut und gestartet. Ein- und Ausklappen, Bibliotheken und Code-Editor im Fenster geprüft. Der Integrationstest lud ArduinoJson aus dem Katalog in einen isolierten Arduino-Benutzerordner, übersprang die bereits installierte Bibliothek beim zweiten Durchlauf und kompilierte einen XIAO-Sketch damit. Es wurde kein Board geflasht.
- **Gerätestatus 0.6.1.** «Meine Geräte» zeigt für ein eindeutig erkanntes registriertes Board den aktuellen COM-Port und «Verbunden» neben «Bearbeiten». Das Projektboard im Fenstertitel bleibt eine separate Anzeige. Der Test prüft den COM-Wechsel und verweigert eine Zuordnung bei mehrdeutiger Identität.
- **Include-Übersicht 0.6.1.** Der Code-Editor zeigt den Prüfbefund für Bibliotheks-Header aus dem Hauptsketch. Installierte Bibliotheken und lokale Dateien erscheinen grün. Orange führt zur Auswahl im Katalog. Rot erklärt, warum ein Header fehlt oder eine Installation gescheitert ist. Ohne Boardprofil wartet die Prüfung. Automatische Installationen betreffen neu hinzugefügte eindeutige Includes.
- **Verifikation 0.6.1.** 17 Rust- und fünf JavaScript-Tests bestanden. Der reale Integrationstest prüfte verfügbare, auswählbare und fehlende Header, installierte ArduinoJson isoliert und kompilierte den XIAO-Sketch. Der Windows-Release-Build ist gestartet. Der Dateidialog konnte für einen visuellen Test nicht zuverlässig automatisiert werden. Die Anzeige am eingesteckten Gerät bleibt als Hardwaretest offen.
- **Gerätezuordnung 0.6.2.** Erkennt der Assistent ein bereits registriertes Board anhand seiner USB-Identität oder einer ausgelesenen Basis-MAC, verwendet er den vorhandenen Geräteeintrag. Weitere USB-Schnittstellen werden nur bei eindeutiger Seriennummer verknüpft. Bestehende USB-Zuordnungen bleiben erhalten. Ohne eindeutige Seriennummer gilt die Zuordnung für die aktuelle Verbindung.
- **Als Nächstes.** Parallele Werkzeuginstallationen und einen getrennten ESP-IDF-Adapter ergänzen. Eine lokale ESP-IDF-Installation wurde im Starter, in der Projekt-Toolchain und in der aktiven Umgebung nicht gefunden. Die Hardware- und Offline-Abnahme für P0.3/P0.4 ist unten aufgeführt.

## 3. Dezember 2026

- **Umzug.** Das Projekt liegt jetzt unter `S:\05 Projekte\05 OpenMCI` mit vollständigem Git-Verlauf und lokaler Toolchain. Der Graph `graphify-out/` ist nicht im Git.
- **Geräteliste als Datei.** Das Inventar liegt in `devices.json` im App-Datenordner, mit Konfliktschutz. Die bisherigen fünf Geräte wurden beim ersten Start aus dem WebView-Speicher übernommen (geprüft).
- **Fester ESP pro Sketch.** `core-studio.json` kennt das optionale Feld `device`. Der Upload folgt dem Port dieses ESP und warnt bei einem anderen registrierten ESP. Die Portwahl-Logik ist in `src/device-target.ts` getestet.
- **P-Touch-Etikett.** PNG-Export für 9–24 mm Band bei 180 dpi. Masse, Kürzen, Escaping und MAC-Kurzform sind getestet. Den Druck im P-touch Editor habe ich nicht geprüft.
- **Versionen.** Notiz und Datum (`version.json`), Liste, Zeilenvergleich und Zurückgehen mit automatischer Vorab-Sicherung. Bei Projekten lässt sich auch ein einzelnes Ziel zurückholen. Getestet sind ein Fehler beim Austausch (der alte Stand bleibt) und das Zurückholen eines einzelnen Ziels.
- **Pin-Daten zentral.** `src/board-pins.json` ersetzt die drei hartcodierten Pinlisten (TS-Designer, TS-Live, Rust-Live).
  - Neue Boards: ESP32 DevKit V1, ESP32-C3 SuperMini und ESP32-C6 DevKitC-1. Ihre Belegung stammt aus dem Herstellerplan und ist am Board ungeprüft.
  - Neue Modi: DAC und Touch, auch im Live-Test.
  - Den ESP32-S2 Mini habe ich bewusst weggelassen, weil seine Stiftbelegung nicht gesichert ist.
- **Verifikation.** 26 Rust- und 28 JS-Tests, TypeScript- und Release-Build. Am Board wurde nichts geflasht.
- **Neue Oberfläche.** Die Oberfläche hat jetzt einen IDE-Aufbau mit Werkzeugleiste, Symbolleiste, Verbindungspanel, unterem Panel (Ausgabe, Probleme, Seriell) und Statusleiste.
  - Hell und Dunkel sind umschaltbar, auch im Code-Editor und in der Pin-Grafik.
  - Neu sind Tastenkürzel wie in der Arduino IDE und eine Startseite ohne offenen Sketch.
  - Die Programmeseite zeigt Projekte als Karten und Versionen als Zeitleiste.
  - Selten genutzte Ansichten laden erst beim Öffnen. Editor und React liegen in eigenen Dateien, deshalb gibt es keine Vite-Warnung mehr.
  - Die Logik und die Tauri-Befehle sind unverändert.
- **Verifikation Oberfläche.**
  - Getestet: 32 JS-Tests (neu: Theme-Wahl und Fehlerliste), der TypeScript- und der Release-Build.
  - Im Browser mit Beispieldaten in Hell und Dunkel angesehen: Editor, Pins, Live (mit simuliertem Seriell), Programme mit Versionen, Geräte mit Etikett und Bibliotheken.
  - Tastenkürzel geprüft: `Ctrl+R` mit absichtlichem Fehler (springt auf «Probleme», Statusleiste rot) und `Ctrl+J`.
  - In der echten App mit Ports und ESP ist die neue Oberfläche noch nicht bedient.

## 5. Dezember 2026

- **P0.5 · Parallele Arduino-Umgebungen.** Neben der Standard-Umgebung erkennt OpenMCI weitere Umgebungen unter `.toolchain/envs/<Name>/` (eigene `cli/arduino-cli.exe` und eigener `data`-Ordner, Bibliotheken bleiben gemeinsam). Ein Build mit Versionsbindung nimmt die erste passende Umgebung. Ohne Bindung bleibt alles wie bisher. Das Manifest speichert die Umgebung (`tool_environment`), Upload und Wiederherstellung flashen mit derselben. Der Starter setzt `OPENMCI_TOOLCHAIN`, sobald `envs` existiert.
- **P0.5 · ESP-IDF-Gerüst.** `core-studio.json` kennt `framework` (`esp-idf`) und `idfVersion`. Beide Felder werden für Arduino-Projekte nicht geschrieben. `idf.rs` findet mehrere ESP-IDF-Versionen nebeneinander (`OPENMCI_IDF_ROOT`, `IDF_PATH`, `C:\Espressif\frameworks`) und wählt nach `idfVersion`. Ausserdem erkennt es IDF-Projekte, baut mit `idf.py` und flasht über esptool mit `flash_args`. `build_and_archive_idf` archiviert die Abbilder mit Unterordnern und SHA-256.
  - Offen: Oberfläche zum Anlegen und Öffnen von IDF-Projekten, Wiederherstellung von IDF-Builds und Live-Test mit IDF.
- **Verifikation.**
  - Getestet: 37 Rust-Standardtests (neu: Umgebungswahl, Befehlsumgebung, IDF-Versionen und Projektordner, Befehlszusammenbau, `flash_args`, IDF-Archiv, Framework-Feld). Dazu die echten Uno-/XIAO-Archiv- und Compilertests, 32 JS-Tests, TypeScript und der Windows-Release-Build.
  - Gefunden und behoben: Die Artefaktprüfung schlug für Dateien in Unterordnern fehl.
  - Nicht geprüft: ein echter ESP-IDF-Build und -Flash (ESP-IDF ist nicht installiert), eine echte zweite Arduino-Umgebung (keine zweite Version installiert) und alles am Board.
- **P0.5 · Oberfläche für ESP-IDF.** Die Startseite hat «Neues ESP-IDF-Projekt». Das legt `CMakeLists.txt`, `main/main.c` und `core-studio.json` mit `idfChip: esp32s3` an. «Öffnen» nimmt auch `.c`/`.cpp`-Dateien in einem IDF-Projekt. Über dem Editor wählst du Chip und gewünschte IDF-Version und siehst die gefundenen Installationen.
  - Kompilieren und Hochladen nutzen `compile_idf` und `upload_idf`. Ohne Installation sind beide Knöpfe mit Begründung gesperrt. Die Statusleiste zeigt «ESP-IDF · Chip».
  - Die Arduino-Include-Prüfung läuft bei IDF nicht. Der Pin-Designer zeigt einen Hinweis und bietet das freie Pinprofil an. Live-Pins bleibt nutzbar, weil es eine eigene Testfirmware lädt.
- **Verifikation Oberfläche.**
  - Getestet: 38 Rust-Tests (neu: IDF-Projekt anlegen, öffnen, speichern, Chip prüfen), die echten Uno-/XIAO-Archivtests, 34 JS-Tests, TypeScript und der Release-Build.
  - Im Browser mit Beispieldaten angesehen: anlegen, falsche und passende Version, Kompilieren, ohne Installation, Pin-Hinweis, Hell und Dunkel, Arduino-Sketch unverändert.
  - Nicht geprüft: echter IDF-Build und -Flash, Bedienung in der echten App.

## 7. Dezember 2026

- **Grundlage.** `npm run check` prüft TypeScript, JS-Tests, Rust-Tests und Clippy in einem Befehl.
- **Aufräumen.** `main.tsx` ist von 1084 auf rund 770 Zeilen geschrumpft. Ausgelagert sind die Seiten Boards, Programme und Start (`src/pages/`), die Port-Verwaltung (`src/ports.ts`) und die gemeinsamen Typen und Helfer (`src/project.ts`). Arduino- und ESP-IDF-Build teilen sich Bestätigung und Ablauf.
- **Behoben.**
  - Der ESP-IDF-Upload warnt jetzt wie der Arduino-Upload, wenn ein falscher oder kein zugeordneter ESP am Port steckt.
  - Nach dem Öffnen eines Sketches springt der Port auf den zugeordneten ESP. Vorher blieb die Auswahl leer, weil das Öffnen selbst als laufender Vorgang galt.
  - Das Firmware-Archiv behält die 20 neusten Builds und jeden Build, der der letzte bestätigte Upload eines Geräts ist. Vorher wuchs es mit jedem Kompilieren.
- **Vorgemerkt.** Multiflash steht im [Spec-Log](SPEC_LOG.md).
- **Verifikation.**
  - Getestet: 38 JS-Tests (neu: Pin-Helfer, Upload-Warnung) und 39 Rust-Tests (neu: Aufräumen des Archivs), TypeScript, Clippy und der Vite-Build.
  - Im Browser mit Beispieldaten: Boards, Projekt wählen und Ziel öffnen, Port folgt dem ESP, ESP-IDF-Upload mit falschem ESP zeigt die Warnung.
  - Nicht geprüft: die echte App, ein echter Build mit vollem Archiv, alles am Board.

### Offene Abnahmen am Gerät

| Prüfung | Erwartung |
|---|---|
| XIAO und Waveshare nacheinander und gemeinsam anstecken | Neue USB-Ports erscheinen einmalig. Mehrere Schnittstellen werden separat angeboten. |
| ESP32-MAC-Abfrage abbrechen | Das Board läuft ohne Neustart weiter. «Basis-MAC lesen» kann erneut angeboten werden. |
| Board wechseln oder abstecken | Die bisherige Portwahl und temporäre Zuordnung werden aufgehoben. Ein Wechsel auf einen anderen COM-Port kann bei eindeutiger Identität zugeordnet werden. |
| Live-Test und Rückkehr | Ein bestätigter regulärer Upload lässt sich auf dasselbe Gerät zurückspielen. Fehlende oder mehrdeutige Identität blockiert die Wiederherstellung. |
| Netzwerk getrennt, Werkzeuge installiert | Offline Editor, Build, USB-Upload, Live-Test und Explorer ausführen. Zusätzlich Netzwerkverkehr prüfen, wenn die Verbindung wieder aktiv ist. |

## 8. Dezember 2026

- **Alle Ziele auf einmal (Multiflash, erste Stufe).** In «Programme und Projekte» lassen sich alle Firmware-Ziele eines Projekts nacheinander kompilieren oder hochladen. Der Port kommt automatisch vom zugeordneten ESP und lässt sich pro Ziel von Hand ändern. Vor jedem Upload werden die Ports neu gelesen. Jedes Ziel zeigt sein eigenes Ergebnis, die Ausgabe ist gesammelt. Abbruch wirkt nach dem laufenden Ziel. Die Logik liegt in `src/multiflash.ts`.
  - Offen gegenüber dem Spec-Log: beliebiger Ordner oder ZIP als Eingabe, gleichzeitige (parallele) Builds, Abbruch mitten im Build, ESP-IDF-Ziele.
- **USB-Erkennung behoben.** Die Arduino-CLI meldet für den eingebauten USB-Anschluss des ESP32-S3 keine Seriennummer. OpenMCI ergänzt sie jetzt aus Windows (`fill_usb_serials`). Diese Seriennummer ist die Basis-MAC, deshalb wird ein registrierter ESP auch ohne gespeicherte USB-Zuordnung erkannt (`matchDevice`).
- **Verifikation.** 40 Rust- und 46 JS-Tests, Clippy, TypeScript und Release-Build. Die echte Portliste dieses PCs zeigt jetzt die Seriennummern von drei eingesteckten ESP32-S3; der Abgleich mit der echten Geräteliste erkennt zwei davon. Der Ablauf «Alle hochladen» ist nur in der Browser-Vorschau mit Beispieldaten bedient. Es wurde kein Board geflasht.

- **Projektbibliothek.** OpenMCI verwaltet einen eigenen Ordner `Projekte` und fragt beim Anlegen nicht mehr nach einem Speicherort.
  - **Ort.** Neben der App. Bei einem Start aus `src-tauri/target/…` liegt er im Projektstamm (`Projekte/`, von Git ausgenommen). Ist der Ort nicht beschreibbar, nimmt OpenMCI `Dokumente\OpenMCI\Projekte`. `OPENMCI_PROJECTS` legt einen anderen Ordner fest.
  - **Aufbau.** `Projekte/<Projekt>/Sketches/<Sketch>/<Sketch>.ino` und `Projekte/<Projekt>/Versionen/<Version>/` (Kopie aller Sketches plus `version.json`). Ein Projektordner enthält damit alles und lässt sich als Ganzes sichern.
  - **Bedienung.** «Neu» öffnet einen Dialog für Projekt und Sketchname. Umlaute und Leerzeichen im Sketchnamen werden umgeschrieben (`Empfänger` → `Empfaenger`). Ein vorhandener Sketch lässt sich in ein Projekt kopieren. Die Startseite zeigt die Projekte. Projekte und Sketches lassen sich löschen; sie landen in `Projekte/.Papierkorb`.
  - **Verlauf.** Versionen heissen automatisch V1, V2, … mit freiwilliger Notiz. Die Zeitleiste zeigt pro Version, welcher Sketch sich um wie viele Zeilen geändert hat, und oben den aktuellen Stand gegenüber der letzten Version. Ein Klick auf einen Sketch zeigt die geänderten Zeilen. Zurückgehen (alle oder ein Sketch) und «Als neues Projekt» bleiben.
  - **Übernahme.** Frühere Projekte und einzelne Programme aus `%LOCALAPPDATA%\ch.corestudio.desktop\Programme` werden einmalig kopiert (ein Programm wird ein Projekt mit einem Sketch). Die alten Daten bleiben liegen. «Einzelne Programme» gibt es nicht mehr.
  - Offen: Umbenennen von Projekten und Sketches, Papierkorb in der Oberfläche, ESP-IDF-Projekte in der Bibliothek (sie fragen weiterhin nach einem Ordner), Verhalten des Ordners bei einer Neuinstallation über das Installationsprogramm.
- **Verifikation.** 44 Rust-Tests (neu: Ort der Bibliothek, mehrere Sketches, Änderungsübersicht, Zeilenzählung, Papierkorb, Übernahme) und 49 JS-Tests (neu: Namen), Clippy, TypeScript und Release-Build. In der Browser-Vorschau mit Beispieldaten bedient: Startseite, Projektübersicht, Projekt mit Sketches, Dialog, Verlauf mit Zeilenvergleich, Version sichern, Löschen, Hell und Dunkel. Die echte App wurde gestartet: `Projekte/` entsteht im Projektstamm und die alten Daten («ESP Net», «neu1» mit Version) sind übernommen. Dabei gefunden und behoben: Die Übernahme konnte unvollständig bleiben; sie ist jetzt gesperrt und wird beim nächsten Start vervollständigt. In der echten App nicht von Hand bedient: Dialog, Versionen, Löschen. Es wurde kein Board geflasht.

- **Ordner in der Projektbibliothek.** Projekte lassen sich in Ordnern beliebig tief gruppieren (`Projekte/<Ordner>/<Ordner>/<Projekt>`). Ein Projekt ist jeder Ordner mit `Sketches` darin, alles andere ist ein gewöhnlicher Ordner. Befehle benennen Projekt oder Ordner über den Pfad in der Bibliothek mit `/` (`ESP-Projekte/Funk/ESP Now`). Neu: Ordner anlegen, leeren Ordner löschen, Projekt oder Ordner verschieben (ein offener Sketch wird vorher gespeichert und geschlossen). Die Namen `Sketches` und `Versionen` sind reserviert. In ein Projekt kommen keine Ordner.
- **Speichern fragt nach Version.** `Ctrl+S` und der Speichern-Knopf zeigen bei Sketches der Bibliothek einen Dialog: nur speichern, oder mit Titel als nächste Version (V1, V2, …) des ganzen Projekts. Enter ohne Titel speichert normal. Das automatische Speichern vor Build und Upload fragt nicht.
- **Sketch-Vergleich.** Die Projektseite hat die Karte «Sketches vergleichen» (`src/compare-view.tsx`): zwei Seiten mit Projekt, Sketch und Stand (aktuell oder Version), auch über Projekte hinweg. Ein Klick auf eine Änderung im Verlauf stellt den Vergleich ein. Verglichen wird die Hauptdatei.
- **Verlauf rechts.** Ab rund 1180 px Seitenbreite steht der Verlauf als eigene Spalte rechts neben Sketches, Vergleich und Multiflash.
- **Alle ESP32-Boards.** `scripts/update-boards.mjs` trägt alle Boards des installierten Arduino-ESP32-Pakets in `src/boards.json` ein (417 zusätzlich zu den 15 gepflegten, markiert mit `generated`). Nach einem Paket-Update erneut ausführen. Eine Pin-Grafik haben weiterhin nur die gepflegten Boards. ESP8266 fehlt, weil dafür ein eigenes Boardpaket nötig ist.
- **Verifikation.** 45 Rust-Tests (neu: Ordner), 50 JS-Tests (neu: Bibliothekspfade), Clippy, TypeScript und Vite-Build. In der Browser-Vorschau mit Beispieldaten bedient: Ordner öffnen, anlegen, löschen, Projekt verschieben, Speichern-Dialog mit und ohne Titel, Vergleich aus dem Verlauf, Boardsuche. Nicht geprüft: die echte App (kein Release-Build, weil die App lief), jedes der 417 Boards (nur die Kennungen stammen aus dem Paket), der gemeldete Upload-Fehler (Fehlermeldung fehlt noch).

- **Ziehen und Umbenennen in der Projektbibliothek.** Projekt- und Ordnerkarten lassen sich mit der Maus auf einen Ordner oder auf einen Teil des Pfads oben ziehen. Mögliche Ziele sind beim Ziehen umrandet. Projekte und Ordner haben einen Knopf «Umbenennen» (`rename_library_item`). Das Fenster hat dafür `dragDropEnabled: false`, sonst fängt Tauri unter Windows das Ziehen ab.
- **Verifikation.** 50 JS-Tests und die 11 Rust-Tests der Bibliothek (Umbenennen ergänzt), TypeScript. In der Browser-Vorschau mit Beispieldaten: Ziehen auf Ordner und Pfad sowie Umbenennen mit Namenskonflikt, ausgelöst über simulierte Ziehereignisse. Nicht geprüft: Ziehen mit echter Maus in der echten App, Clippy, Release-Build.

- **Duplizieren und Rechtsklick-Menü.** Ein Rechtsklick auf eine Projekt- oder Ordnerkarte zeigt Öffnen, Umbenennen, Duplizieren, Im Explorer zeigen und Löschen. Duplizieren (`copy_library_item`) legt «Name Kopie» daneben an, samt Sketches und Versionen; im Projekt gibt es dafür auch einen Knopf. Ordner lassen sich weiterhin nur leer löschen.
- **Verifikation.** 50 JS-Tests, die 11 Rust-Tests der Bibliothek (Duplizieren ergänzt), TypeScript und Clippy. In der Browser-Vorschau mit Beispieldaten per Maus bedient: Menü öffnen, Duplizieren, Umbenennen, gesperrtes Löschen bei gefülltem Ordner. Nicht geprüft: Löschen über das Menü, die echte App, Release-Build.

- **Symbol und Titelbild für Projekte.** Im Projekt öffnet der Bild-Knopf die Wahl aus 18 Symbolen und ein Titelbild von diesem PC (PNG, JPG, WebP, GIF bis 4 MB). Das Bild wird in den Projektordner kopiert (`Titelbild.*`), das Symbol steht in `projekt.json`. Karten und Projektseite zeigen beides. Die Oberfläche bekommt das Bild als `data:`-Adresse (`project_cover`); dafür erlaubt die CSP `img-src 'self' data:`.
- **Verifikation.** `npm run check` vollständig: TypeScript, 50 JS-Tests, 46 Rust-Tests (neu: Symbol und Titelbild), Clippy. In der Browser-Vorschau mit Beispieldaten: Symbol wählen, Titelbild setzen, Anzeige auf Karte und Projektseite. Nicht geprüft: Bildauswahl und Anzeige eines echten Bilds in der echten App.
- **Vorbereitung für GitHub.** Zweig heisst `main`, `.gitignore` schliesst lokale Einstellungen, `.env` und Logdateien aus. Es gibt keine Gegenstelle; hochgeladen wurde nichts. Eine Lizenzdatei fehlt bewusst (für ein privates Repository nicht nötig).

- **Werkzeuge einrichten.** Die installierte App braucht den Starter nicht mehr.
  - **Installer.** Das NSIS-Paket enthält das Arduino CLI 1.6.0 mit Lizenz (`tools/`).
  - **Start.** Ohne Starter-Variablen zeigt OpenMCI auf `%LOCALAPPDATA%\ch.corestudio.desktop\toolchain` (`OPENMCI_TOOLS_HOME` legt einen anderen Ordner fest). Ausserdem setzt es die Espressif-Paketquelle und, falls vorhanden, das neuste esptool. Die Reihenfolge ist Starter → mitgeliefert → PATH (`toolchain::configure_startup`, läuft vor dem Start von Tauri).
  - **Seite.** «Werkzeuge einrichten» (`src/pages/SetupPage.tsx`, `src-tauri/src/setup.rs`) zeigt CLI, ESP32, esptool, Leerzeichen-Korrektur und AVR. Auf Klick lädt sie Paketlisten, `esp32:esp32@4.0.0` und/oder `arduino:avr` und den Bibliothekskatalog und setzt die Korrektur in `platform.local.txt`. Die Ausgabe erscheint live.
  - **Hinweise.** Die Startseite weist auf fehlende Werkzeuge hin. Auf der Boards-Seite gibt es einen Knopf. «Kompilieren» nennt im Tooltip das fehlende Paket.
  - Offen: Abbrechen während des Downloads, Signatur des Installers, USB-Treiber für Klon-Boards.
- **Verifikation.** `npm run check` vollständig: TypeScript, 54 JS-Tests (neu: Einrichtungsstand), 53 Rust-Tests (neu: Startauflösung, esptool-Wahl, Leerzeichen-Korrektur, Paketwahl), Clippy. Echter Installationstest (ignoriert, mit Internet): `arduino:avr` in einen leeren Ordner mit Leerzeichen im Namen geladen und Blink für den Uno gebaut. Release-Build und NSIS-Installer (19,3 MB) enthalten `tools/arduino-cli.exe`. In der Browser-Vorschau bedient: Hinweis auf der Startseite, Seite mit fehlendem Paket und fehlendem CLI, Einrichten mit Log, Tooltip am gesperrten «Kompilieren». Nicht geprüft: Bedienung in der echten App (Zugriff für die Fernsteuerung kam nicht zustande), der grosse ESP32-Download über die Seite, die Installation aus dem Setup, ein fremder PC.

## 9. Dezember 2026

- **Werkzeuge einrichten in der echten App getestet.** Dabei gefunden und behoben:
  - **Ungefragter Download.** Das Arduino CLI lud beim ersten Start ohne Klick Paketlisten und Hilfsprogramme. Vor der Einrichtung sind jetzt nur noch `version` und `config` erlaubt (`toolchain::needs_setup`); bis dahin zeigt die App keine USB-Ports.
  - **Cloud-Abfrage bei der Portsuche.** `board list` fragte `api2.arduino.cc` nach den angesteckten USB-Geräten, auch beim Start über den Starter und schon vor diesem Umbau. Das ist abgeschaltet (`ARDUINO_NETWORK_CLOUD_API_SKIP_BOARD_DETECTION_CALLS`).
  - **Installierte Pakete.** «Einrichten» hätte eine andere vorhandene ESP32-Version durch 4.0.0 ersetzt. Vorhandene Pakete bleiben jetzt unverändert.
  - **Live-Ausgabe.** Fortschrittszeilen klebten zusammen.
- **Verifikation.** `npm run check`: TypeScript, 54 JS-Tests, 57 Rust-Tests, Clippy. Netzzugriffe über einen lokalen Fang-Proxy gemessen.
  - In der echten App mit leerem Werkzeugordner (Leerzeichen im Pfad, ohne Starter) bedient: Hinweis, Einrichtungsseite, AVR-Paket laden mit Live-Ausgabe, Board Uno wählen, Blink kompilieren («Build erfolgreich»). Über den Starter: alle Punkte grün mit «lokale Toolchain».
  - Nach diesem Durchgang geändert und nur automatisch getestet: Live-Ausgabe, Umgang mit installierten Paketen.
  - Nicht geprüft: ESP32-Download über die Seite, Installation aus dem Setup, fremder PC, Upload auf ein Board, Netzzugriffe bei Build und Upload.

### Roadmap P0 bis P3

Alles unten ist ohne Board gebaut. Am Gerät ist davon nichts geprüft.

- **P0.6/P3.1 · Mehrere Dateien.** Reiter, geteilte Ansicht, Dateiliste und Suche im ganzen Sketch. Zusätzliche C/C++-Dateien lassen sich anlegen und bearbeiten. Fehler in Zusatzdateien erscheinen unter «Probleme».
- **P1.1 · Eigene Boards.** Unter «Erweiterungen» beschreibst du Pins links und rechts, dazu freiwillig ein SVG-Bild. Das Board erscheint im Pin-Designer und in den Live-Pins. Das SVG ist nur ein Bild; die Pins liegen nicht auf frei gewählten Stellen des Bilds.
- **P1.2/P1.3 · Konfiguration.** Neue Seite mit Build-Profilen, Schnittstellen (I2C, SPI, UART, TWAI), Tasks, Ressourcen, ESP-NOW und Variablen. Der erzeugte Code steht in eigenen Dateien (`core_studio_config.h`, `core_studio_diag.h`, `core_studio_espnow.h`). Im Sketch stehen nur markierte Einbindungszeilen.
- **P1.4 · Live.** LOW grau, HIGH rot, Volt-Anzeige, freiwillige Diagnose im eigenen Programm, Ausgänge «freigeben», Tastatur- und Controller-Zuordnung (Esc stoppt). Forcing gibt es nur für Digitalausgänge.
- **P2 · Builds.** Archivseite mit Protokoll, Partitionen und erneutem Flashen, Balken für Flash und RAM, bis zu drei Builds gleichzeitig, Debugger über Arduino CLI in einem eigenen Fenster.
- **P2 · Weiteres.** Lokales Git (Push und Pull nur auf Klick), Plotter mit Trigger und CSV, Task-Auslastung, `Dokumentation.md` pro Projekt mit eigenem Notizbereich, Bibliotheksversion pro Sketch.
- **P3 · Vorlagen, Erweiterungen, Layouts, Sprache.** Sechs Vorlagen und eigene, [Erweiterungen](ERWEITERUNGEN.md) als reine Daten, benannte Fensterlayouts, Deutsch und Englisch für Rahmen und Startseite.
- **Offen.**
  - ESP-IDF am Board flashen. Gebaut ist es mit ESP-IDF 5.5.6 für ESP32, S3, C3 und C6.
  - Terminal in der App (es öffnet stattdessen PowerShell im Projektordner).
  - Signierte Releases: brauchen einen Schlüssel des Projektinhabers.
  - JTAG-Bedienung in der Oberfläche.
- **Verifikation.** `npm run check` vollständig: TypeScript, 86 JS-Tests, 75 Rust-Tests, Clippy. Dazu sieben Tests mit echtem Compiler und der Release-Build. Die echte App startet und schliesst ohne offene Änderungen sauber. Der erzeugte Code kompiliert ohne Warnung für XIAO ESP32-S3, ESP32, C3, C6 und Uno. Die sechs Vorlagen kompilieren für XIAO ESP32-S3. In der Browser-Vorschau mit Beispieldaten bedient: alle neuen Seiten, eigenes Board, Vorlage, Sprache, Layout über Neuladen, Live-Pins, Plotter, parallele Builds, Dokumentation. Nicht geprüft: Bedienung der neuen Seiten in der echten App, die Warnung beim Schliessen mit ungespeicherten Änderungen, alles am Board, ESP-IDF, Debugger.

- **GitHub-Struktur.** Lizenz (GPL-3.0-or-later), Fremdlizenzen, Beitrags- und Sicherheitsregeln, Issue-Vorlagen und automatische Prüfung (`.github/workflows/ci.yml`) ergänzt. Die ausführliche README ist jetzt das [Handbuch](HANDBUCH.md). `npm run setup` holt das Arduino CLI, damit ein frischer Checkout baut. Echte MAC-Adressen in Tests sind ersetzt. Hochgeladen wurde nichts; die offenen Schritte stehen in einer Anleitung, die nur lokal liegt.
- **Verifikation.** In einer frischen Kopie des Arbeitsstands: `npm ci`, `npm run setup` (mit vorhandener ZIP-Datei), `npm run build` und `npm run check` mit 86 JS-Tests, 75 Rust-Tests und Clippy. Das Ersetzen der E-Mail im Verlauf in einer Wegwerf-Kopie. Nicht geprüft: die Prüfung auf GitHub selbst, der Download in `npm run setup`, der Installer-Build.

- **Anschlüsse in den Live-Pins.** UART, I2C, SPI und CAN lassen sich über dem Board hinzufügen und per Drag-and-drop auf Pins legen (`src/live-bus.ts`, `src/ui/LiveBuses.tsx`). Das Testprogramm enthält nur die gewählten Anschlüsse und meldet Art, Pins und Geschwindigkeit; OpenMCI sendet nur an einen Anschluss, der gerade gemeldet wird. Rust prüft die Belegung unabhängig von der Oberfläche. Der Sendepuffer des Testprogramms ist jetzt 1024 Byte gross: mit 128 Byte hätten bei vielen Pins an einem USB-Seriell-Wandler Messwerte gefehlt (aus dem Code abgeleitet, nicht gemessen).
- **Verifikation.** 95 JS-Tests, 82 Rust-Tests, Clippy und TypeScript. Testprogramme mit echtem Compiler gebaut: mit Anschlüssen für XIAO ESP32-S3, Waveshare N8R8, ESP32, C3 und C6, ohne Anschlüsse für dieselben Boards. In der Browser-Vorschau mit Beispieldaten: ziehen, anklicken, starten, UART lesen und senden, I2C lesen, SPI und CAN, hell und dunkel. In der gebauten App mit nachgestellten Ziehereignissen: Anschluss hinzufügen und RX auf einen Pin legen. Nicht geprüft: alles an einem echten Board mit angeschlossenem Gerät, Ziehen mit echter Maus in der App.

### Simulator, Schreibhilfe, Bauteile, WLAN-Update, Englisch

- **Simulator.** Baut das Programm für Espressifs QEMU und startet es ohne Board (`src-tauri/src/simulator.rs`, `simulator.cpp`, `src/ui/SimulatorPanel.tsx`). Die Pin-Funktionen melden an OpenMCI statt an echte Pins.
- **Schreibhilfe.** clangd von Espressif mit den Compiler-Angaben des gewählten Boards (`codehelp.rs`, `src/lsp.ts`, `src/editor-help.ts`).
- **Bauteile.** 16 Bauteile erzeugen `core_studio_parts.h` (`src/parts.ts`).
- **Update über WLAN.** Erzeugt `core_studio_ota.h` und sendet mit Espressifs `espota` (`ota.rs`). Das Passwort steht in `wlan_geheim.h` und wird aus Git herausgehalten.
- **Eigenes Fenster.** Das untere Feld lässt sich abdocken (`src/ui/PopOut.tsx`). Es zeigt nur Inhalt des Hauptfensters und lädt keine fremden Seiten.
- **Englisch.** Alle Texte der Seiten und Meldungen gehen beim Anzeigen durch eine Tabelle (`src/translate.ts`, `src/english.ts`). Was dort fehlt, bleibt deutsch.
- **Bewusst offen.** Blockprogrammierung (CS-07), MicroPython und Rust, Linux und macOS, signierte Updates.

### FreeRTOS-Blöcke und Abfolge

- **Blöcke.** Ein Sketch lässt sich normal oder mit FreeRTOS programmieren. Jeder Task ist eine Datei `task_<name>.ino`; das Arduino CLI fügt die Dateien vor dem Kompilieren selbst zusammen. Ansichten in `src/pages/RtosView.tsx`, Logik in `src/rtos.ts`. Umbenennen und Löschen läuft über `files.rs` und lässt nur Blockdateien zu.
- **Abfolge.** Der Baukasten erzeugt `run_flow()` in `core_studio_config.h`. Es läuft als eigener Task und startet über eine markierte Zeile am Anfang von `loop()`. Sketches ohne Abfolge erzeugen denselben Code wie vorher.
- **Verifikation.** 130 JS-Tests, 100 Rust-Tests, Clippy und TypeScript. Echter Compiler: ein Beispiel mit allen Schritt-Arten für ESP32, S3 und C3 (auf dem S3 mit allen Warnungen eingeschaltet, keine gemeldet); der Gesamtcode als eine Datei ergibt dieselbe Programmgrösse; ein absichtlicher Fehler zeigt auf Block und Zeile. Simulator: richtige Reihenfolge auf ESP32, S3 und C3. Browser-Vorschau mit Beispieldaten: anlegen, umbenennen, löschen, speichern, Abfolge ändern, Sketch wechseln, hell, dunkel und englisch. Nicht geprüft: echtes Board, Bedienung im echten App-Fenster, Ziehen mit echter Maus.

## 10. Dezember 2026

- **Echte App und Installer geprüft (0.6.2).** Code wurde dabei nicht geändert.
- **Verifikation.** `npm run check` (TypeScript, JS-Tests, 100 Rust-Tests, Clippy), Release-Build und NSIS-Installer (20,7 MB).
  - In der gebauten App mit echter Maus und Tastatur bedient, in einem Test-Projektordner (`OPENMCI_PROJECTS`): Ordner anlegen, Projekt auf einen Ordner ziehen, Ordner duplizieren und umbenennen, gesperrtes Löschen bei gefülltem Ordner, Projekt über das Menü löschen (mit Rückfrage), Titelbild über den Dateidialog wählen und anzeigen, Warnung beim Schliessen mit ungespeicherten Änderungen, Kompilieren für XIAO ESP32-S3 über die lokale Toolchain («Build erfolgreich»).
  - Installer still (`/S`) über eine vorhandene Installation ausgeführt: Programm und `tools/arduino-cli.exe` (1.6.0) liegen in `%LOCALAPPDATA%\OpenMCI`, der Eintrag unter «Apps» stimmt, die installierte App startet und schliesst sauber.
- **Aufgefallen.**
  - Der Installer ersetzt die Verknüpfungen «OpenMCI» im Startmenü und auf dem Desktop. Wer dort den Starter `Start-OpenMCI.cmd` verknüpft hat, verliert ihn.
  - Als Herausgeber steht unter «Apps» «corestudio» (aus der Kennung abgeleitet; `bundle.publisher` war nicht gesetzt). Inzwischen behoben: Herausgeber ist «Fabian Schmid».
  - Die App lässt sich mehrfach starten; zwei Fenster können dieselben Projekte öffnen.
  - Der Installer ist nicht signiert.
- **Behoben.**
  - Herausgeber: `bundle.publisher` ist «Fabian Schmid». Nach der Installation steht er unter «Apps» und in den Dateieigenschaften.
  - Ein Fenster: Ein zweiter Start beendet sich und holt das laufende Fenster nach vorn (`tauri-plugin-single-instance`, nur im Release-Build). Geprüft mit zwei Starts der gebauten App, auch aus minimiertem Zustand; danach `npm run check` mit 131 JS-Tests, 100 Rust-Tests und Clippy.
- **Nicht geprüft.** Installation mit Klicks durch den Assistenten, Erstinstallation auf einem PC ohne frühere Installation, Deinstallation, fremder PC, ESP32-Download über «Werkzeuge einrichten», die Seiten Konfiguration, Builds, Git, Erweiterungen und Live in der echten App, alles am Board.

### FreeRTOS-Erkennung

- **Umsetzung.** `src/rtos-scan.ts` liest die Quellen mit dem C++-Parser des Editors und findet Tasks, Ressourcen, Verbindungen und die Startreihenfolge. `src/pages/FoundView.tsx` zeigt sie in der Blockansicht. Der Code wird nie umgebaut: Blöcke sind Ausschnitte der offenen Datei.
- **Verifikation.** 9 neue JS-Tests und TypeScript; dazu die vier FreeRTOS-Beispiele aus dem ESP32-Paket 4.0.0. Browser-Vorschau mit Beispieldaten: Blöcke, Abfolge, Werte ändern, tippen (auch unfertigen Code), speichern, Sprung zum Fehler, Umschalten.
- **Grenzen.** Erkannt wird, was direkt im Quelltext steht. Tasks aus Bibliotheken oder hinter eigenen Makros fehlen.
- **Nicht geprüft.** Gebaute App, echtes Board und ein echtes ESP-IDF-Projekt.
