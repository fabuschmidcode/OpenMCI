# OpenMCI – Verbindliche Zielarchitektur und Weiterentwicklungsauftrag

## 1. Ausgangslage und Arbeitsauftrag

OpenMCI befindet sich bereits in einem fortgeschrittenen Entwicklungsstadium. Dieses Dokument beschreibt das langfristige Endziel der Anwendung auf Grundlage von 50 abgeschlossenen Architekturentscheidungen.

Es handelt sich ausdrücklich **nicht um einen Auftrag zur Neuentwicklung der Anwendung**.

### Vorgehensweise

1. Analysiere das gesamte bestehende Repository, die Architektur, den Quellcode und die vorhandene Dokumentation.
2. Vergleiche den aktuellen Entwicklungsstand mit der nachfolgenden Zielarchitektur.
3. Identifiziere bereits vollständig umgesetzte, teilweise umgesetzte und fehlende Funktionen.
4. Überprüfe bestehende Architekturentscheidungen auf Kompatibilität mit dem Endziel.
5. Erhalte funktionierende Komponenten und bereits entwickelte Benutzeroberflächen.
6. Vermeide unnötige Neuentwicklungen, Duplikate und Architekturwechsel.
7. Passe bestehende Komponenten gezielt an, sofern dies erforderlich ist.
8. Erstelle eine priorisierte Roadmap für sämtliche noch offenen Anforderungen.
9. Arbeite die Roadmap schrittweise und nachvollziehbar ab.
10. Aktualisiere nach jeder abgeschlossenen Entwicklungsphase die Projektdokumentation und den Fortschrittsstatus.

Bestehende Entscheidungen, welche der nachfolgenden Zielarchitektur nicht widersprechen, sollen erhalten bleiben.

## 2. Produktvision

OpenMCI soll eine moderne, leistungsfähige und modulare Entwicklungsumgebung für Mikrocontroller und Embedded-Systeme werden.

Die Anwendung kombiniert die Vorteile klassischer Entwicklungsumgebungen wie Arduino IDE, professioneller Embedded-Entwicklungswerkzeuge und industrieller SPS-Programmierumgebungen.

Der Schwerpunkt liegt auf:

- Klassischer C/C++-Programmierung
- Mikrocontroller-Konfiguration
- FreeRTOS-Entwicklung
- SPS-ähnlichen Programmstrukturen
- Hardwarediagnose
- Live-Steuerung von Ein- und Ausgängen
- Geräteverwaltung
- Firmwareverwaltung
- Kommunikation zwischen Mikrocontrollern
- Technischer Dokumentation
- Simulation und Debugging

OpenMCI soll sowohl für Einsteiger als auch für professionelle Embedded-Entwickler geeignet sein.

Die Anwendung enthält ausdrücklich keine KI-Funktionen. Codex und andere KI-Entwicklungswerkzeuge dürfen zur Entwicklung von OpenMCI verwendet werden, sind jedoch kein Bestandteil des Produkts.

---

# 3. Verbindliche Architekturentscheidungen

## Bereich 1 – Systemgrundlagen

### CS-01 – Modulare Mikrocontroller-Architektur

OpenMCI wird als universelle und modular erweiterbare Entwicklungsumgebung aufgebaut.

Der anfängliche Schwerpunkt liegt auf der ESP32-Familie. Weitere Mikrocontroller-Architekturen sollen später integriert werden können, ohne grundlegende Systemkomponenten neu entwickeln zu müssen.

Mikrocontrollerspezifische Funktionen sind möglichst von allgemeinen IDE-Funktionen zu trennen.

### CS-02 – Betriebssysteme

Windows besitzt in der Entwicklung die höchste Priorität.

Die Architektur soll eine spätere Unterstützung von Linux und macOS ermöglichen.

### CS-03 – Desktop-Anwendung

OpenMCI ist eine eigenständige Desktop-Anwendung.

Keine notwendige Webanwendung, Cloud-Infrastruktur oder serverbasierte Entwicklungsumgebung.

Die bereits vorhandene technische Grundlage soll beibehalten werden, sofern sie mit diesem Ziel kompatibel ist.

### CS-04 – Frameworks

Unterstützung von:

- Arduino Framework
- Nativem ESP-IDF

Beide Frameworks sollen unabhängig voneinander ausgewählt und verwendet werden können.

### CS-05 – Programmiersprachen

Primäre Unterstützung von C und C++.

MicroPython und Rust werden als spätere Erweiterungen vorgesehen.

## Bereich 2 – Programmierung und Projekte

### CS-06 – Programmiermodelle

Unterstützung verschiedener Programmiermodelle:

- Klassische Arduino-Programmierung
- Native Embedded-Programmierung
- FreeRTOS-basierte Programmierung
- SPS-ähnliche zyklische Programmstrukturen

Der Entwickler entscheidet selbst, welches Modell verwendet wird.

### CS-07 – Grafische Programmierung

Langfristig soll eine einfache grafische Programmierumgebung nach dem Vorbild von Siemens LOGO! integriert werden.

Diese Funktion gehört zunächst in den Backlog.

Eine vollständige industrielle FUP- oder KOP-Implementierung ist für die erste Entwicklungsphase nicht erforderlich.

### CS-08 – Mehrere Mikrocontroller pro Projekt

Ein Projekt kann mehrere Mikrocontroller enthalten.

Jeder Mikrocontroller besitzt eine individuelle:

- Firmware
- Hardwarekonfiguration
- Pinbelegung
- Programmlogik
- Build-Konfiguration
- Bibliothekszuordnung
- Versionshistorie

Gemeinsame Projektressourcen sollen bei Bedarf verwendet werden können.

### CS-09 – Mehrere Projekte

Mehrere Projekte können gleichzeitig innerhalb eines Arbeitsbereichs geöffnet und bearbeitet werden.

### CS-10 – Offenes Dateiformat

Projekte basieren auf einer offenen, nachvollziehbaren Verzeichnisstruktur.

Quellcode bleibt in gewöhnlichen Quelldateien gespeichert.

Konfigurationen und Metadaten sollen in offenen, maschinenlesbaren Formaten wie JSON gespeichert werden.

Keine unnötige Bindung an proprietäre Dateiformate.

Vollständige Git-Kompatibilität.

## Bereich 3 – Versionsverwaltung und Abhängigkeiten

### CS-11 – Git-Integration

Integration einer Git-Verwaltung mit mindestens:

- Commit
- Branches
- Merge
- Änderungsübersicht
- Versionsvergleich
- GitHub-Anbindung
- Push und Pull

Die Verwendung von Git bleibt optional.

### CS-12 – Firmware-Versionsverwaltung

Jeder erfolgreich erstellte Firmware-Build kann historisiert werden.

Zu erfassen sind unter anderem:

- Firmware-Version
- Build-Zeitpunkt
- Zielhardware
- Build-Konfiguration
- Framework-Version
- Compiler-Version
- Bibliotheksversionen
- Build-Artefakte
- Zugehöriger Quellcode-Stand

Frühere Firmware-Versionen sollen erneut auf Geräte übertragen werden können.

### CS-13 – Zentrale Bibliotheksverwaltung

Bibliotheken werden zentral heruntergeladen und für sämtliche Projekte verfügbar gemacht.

Bei Eingabe eines unbekannten `#include` soll OpenMCI passende Bibliotheken erkennen und eine automatische Installation ermöglichen.

Bei eindeutiger Zuordnung kann die Installation automatisiert erfolgen. Bei mehrdeutigen Bibliotheken muss eine Auswahl möglich sein.

Jedes Projekt und jede Firmware-Version speichert die tatsächlich verwendeten Bibliotheken inklusive Versionsnummern.

Unterschiedliche Bibliotheksversionen müssen parallel verfügbar sein können.

Bibliotheksupdates dürfen bestehende Projekte nicht unkontrolliert verändern.

### CS-14 – Toolchain-Verwaltung

Mehrere Versionen von Compilern, Frameworks und Entwicklungswerkzeugen können parallel installiert werden.

Jedes Projekt beziehungsweise Firmware-Ziel verwendet definierte Versionen.

Ziel sind nachvollziehbare und möglichst reproduzierbare Builds.

### CS-15 – Automatisch generierter Code

Automatisch generierter Code wird von manuell geschriebenem Benutzercode getrennt.

Codegeneratoren dürfen Benutzercode niemals unkontrolliert überschreiben.

Alle automatisch unterstützten Funktionen müssen grundsätzlich auch manuell implementierbar sein.

## Bereich 4 – Hardware- und Boardverwaltung

### CS-16 – Board-Bibliothek

Zentrale Bibliothek für:

- Offizielle Board-Definitionen
- Community-Boards
- Benutzerdefinierte Boards

Board-Definitionen enthalten sämtliche relevanten technischen Eigenschaften und Einschränkungen.

### CS-17 – Grafischer Board-Designer

Integration eines grafischen Board-Editors.

Unterstützung von:

- SVG-Import
- Interaktiven SVG-Board-Darstellungen
- Individuell anklickbaren Pins
- Pin-Zuordnung
- Board-Abmessungen
- Pin-Beschriftungen
- Pin-Fähigkeiten
- Technischen Einschränkungen

Board-Grafiken sollen möglichst als echte, interaktive SVG-Objekte aufgebaut werden und nicht lediglich als Fotos mit darübergelegten Schaltflächen.

### CS-18 – Sensoren und Aktoren

Sensoren und Aktoren werden zunächst manuell konfiguriert und programmiert.

Ein späterer Komponenten-Konfigurator für bekannte Sensoren, Aktoren und Module wird im Backlog berücksichtigt.

### CS-19 – Hardwarekonfiguration

Der Schwerpunkt liegt auf der Board- und Pin-Konfiguration.

Ein vollständiger grafischer Schaltplan- oder Verdrahtungseditor ist nicht Bestandteil des primären Entwicklungsziels.

### CS-20 – Hardwarevalidierung

OpenMCI berücksichtigt die tatsächlichen Fähigkeiten jedes Pins.

Nur technisch unterstützte Pin-Modi dürfen über den grafischen Konfigurator ausgewählt werden.

Beispiele:

- Digital Input
- Digital Output
- Analog Input
- PWM Output
- Echter DAC Output
- Unbenutzt

PWM und DAC sind technisch getrennt zu behandeln.

Pins ohne ADC-Funktion dürfen nicht als analoge Eingänge konfiguriert werden.

Pins ohne DAC-Funktion dürfen nicht als echte Analogausgänge konfiguriert werden.

Zusätzlich sind zu berücksichtigen:

- Boot- und Strapping-Pins
- Erforderliche HIGH-/LOW-Zustände beim Start
- Reservierte USB-Pins
- Flash-Pins
- PSRAM-Pins
- Chipabhängige Einschränkungen
- Boardabhängige Einschränkungen
- Mehrfachbelegungen
- Schnittstellenkonflikte

Ungültige grafische Konfigurationen werden verhindert. Potenziell problematische Konfigurationen werden mit verständlichen Warnungen versehen.

Manuell geschriebener Code bleibt möglich.

## Bereich 5 – Geräte und Kommunikation

### CS-21 – Physische Gerätebibliothek

Zentrale Verwaltung aller tatsächlich vorhandenen Mikrocontroller.

Ein physisches Gerät ist von einer allgemeinen Board-Definition zu unterscheiden.

Mögliche Geräteeigenschaften:

- Individuelle Geräte-ID
- Gerätename
- Hersteller
- Board-Modell
- Chip-Modell
- MAC-Adressen
- Seriennummer, sofern verfügbar
- Projektzuordnung
- Firmware-Version
- Letzter bekannter USB-Port
- Letzte Verbindung
- Notizen

Die Geräteidentität darf nicht ausschliesslich vom COM-Port abhängig sein.

### CS-22 – Automatische USB-Geräteerkennung

Neu angeschlossene Mikrocontroller sollen automatisch erkannt werden.

OpenMCI bietet an, das Gerät abzufragen und zu registrieren.

Eine Geräteabfrage, die einen Reset verursachen könnte, erfolgt erst nach Zustimmung des Benutzers.

Die Identifikation soll möglichst ohne Veränderung der vorhandenen Firmware erfolgen.

### CS-23 – ESP-NOW-Netzwerkeditor

Integration eines grafischen ESP-NOW-Konfigurators.

Registrierte Mikrocontroller können ausgewählt und miteinander verbunden werden.

Der Konfigurator unterstützt:

- Gerätezuordnung
- MAC-Adressen
- Kommunikationsbeziehungen
- Sender und Empfänger
- Peer-Konfiguration
- Optionale automatische Codegenerierung

Eine vollständig manuelle ESP-NOW-Implementierung bleibt möglich.

### CS-24 – Schnittstellen-Konfigurator

Zentraler grafischer Konfigurator für Schnittstellen wie:

- I2C
- SPI
- UART
- CAN beziehungsweise TWAI
- Weitere hardwarespezifische Schnittstellen

Unterstützung von automatischer Initialisierung, Pin-Zuordnung und Konfliktprüfung.

**Verbindliche projektweite Regel:** Sämtliche Konfiguratoren sind optional. Das gesamte Projekt muss auch ohne automatische Konfiguratoren und ohne automatisch generierten Code programmiert werden können.

### CS-25 – Firmware-Übertragung

Primärer Übertragungsweg ist USB.

USB-Flashing muss zuverlässig, vollständig und komfortabel implementiert sein.

Drahtlose Firmware-Updates über WLAN beziehungsweise OTA werden langfristig unterstützt, besitzen jedoch eine niedrigere Entwicklungspriorität.

## Bereich 6 – FreeRTOS

### CS-26 – Task-Typen

Unterstützung von:

- Zyklischen Tasks
- Ereignisgesteuerten Tasks
- Einmalig ausgeführten Tasks

Die grafische Task-Konfiguration soll entsprechende Programmstrukturen generieren können.

### CS-27 – Vollständige Task-Konfiguration

Konfigurierbare Eigenschaften umfassen:

- Task-Name
- Task-Typ
- Zykluszeit
- Priorität
- Stack-Grösse
- CPU-Core beziehungsweise Core-Affinität
- Watchdog-Konfiguration
- Startbedingungen

Tasks sollen übersichtlich organisiert und bei Bedarf in eigenen Quelldateien abgelegt werden können.

### CS-28 – Variablenverwaltung

Integration einer zentralen Variablenübersicht.

Variablen müssen weiterhin vollständig manuell im Quellcode deklariert werden können.

Die Übersicht soll, soweit technisch ermittelbar, folgende Informationen anzeigen:

- Variablenname
- Datentyp
- Gültigkeitsbereich
- Deklarationsort
- Initialwert
- Verwendungsstellen
- Aktueller Wert bei aktiver Diagnose

Eine verpflichtende Deklaration über einen grafischen Variablenmanager ist ausdrücklich nicht vorgesehen.

### CS-29 – Ressourcenmanager

Zentrale Verwaltung von FreeRTOS-Kommunikations- und Synchronisationsmechanismen:

- Mutexes
- Queues
- Semaphoren
- Weitere unterstützte FreeRTOS-Ressourcen

Optionale automatische Codegenerierung.

Vollständige manuelle Implementierung weiterhin möglich.

### CS-30 – FreeRTOS-Live-Diagnose

Umfangreiche Live-Diagnose mit:

- CPU-Auslastung
- Auslastung einzelner CPU-Cores
- Task-Status
- Task-Laufzeiten
- Stack-Nutzung
- Zykluszeiten
- Zyklusabweichungen
- Task-Prioritäten

Die Diagnosefunktionen dürfen nur bei entsprechender Firmware-Unterstützung als verfügbar dargestellt werden.

## Bereich 7 – Compiler und Build-System

### CS-31 – Build-Profile

Mehrere Build-Profile pro Firmware-Ziel.

Standardprofile:

- Debug
- Release

Zusätzlich frei definierbare Benutzerprofile.

### CS-32 – Compiler-Optimierung

Vordefinierte Compiler-Konfigurationen für:

- Geschwindigkeit
- Geringen Speicherbedarf
- Debugging
- Standardbetrieb

Eigene Compiler-Flags und erweiterte Einstellungen müssen möglich sein.

### CS-33 – Kontinuierliche Fehlerprüfung

Fehler sollen möglichst bereits während der Programmierung erkannt werden.

Zu prüfen sind:

- Syntax
- Datentypen
- Deklarationen
- Bibliotheksabhängigkeiten
- Hardwarekonfiguration
- Pin-Konflikte
- Build-Konfiguration

Die Live-Validierung ersetzt nicht die endgültige Prüfung durch den Compiler und Linker.

### CS-34 – Build-Artefakte

Erfolgreiche Builds speichern sämtliche relevanten verfügbaren Artefakte:

- Flashbare Firmware
- BIN-Dateien
- ELF-Datei
- MAP-Datei
- Build-Protokoll
- Build-Metadaten
- Versionsinformationen
- Abhängigkeitsinformationen

Die Firmware-Historie muss auf diese Artefakte zugreifen können.

### CS-35 – Parallele Builds

Einzelne Mikrocontroller oder sämtliche Mikrocontroller eines Projekts können kompiliert werden.

Mehrere unabhängige Builds sollen parallel ausführbar sein.

Die Parallelisierung muss die verfügbaren Systemressourcen berücksichtigen.

## Bereich 8 – Live-Modus, Simulation und Diagnose

### CS-36 – Optionale Diagnose-Runtime

Es werden zwei grundsätzlich unterschiedliche Betriebsarten unterstützt.

**Temporärer Hardware-Testmodus:**

OpenMCI erstellt und überträgt eine temporäre Test-Firmware auf den Mikrocontroller.

Diese Firmware dient der direkten Hardwarediagnose und I/O-Steuerung, auch wenn das eigentliche Anwendungsprogramm noch nicht fertiggestellt ist.

**Reguläre Anwendungsfirmware:**

Über eine Checkbox kann der Benutzer Diagnosefunktionen automatisch in die eigentliche Firmware integrieren lassen.

Die Diagnosefunktionen bleiben abwählbar, insbesondere zur Einsparung von:

- Flash-Speicher
- RAM
- CPU-Ressourcen
- Kommunikationsbandbreite

Produktive Firmware muss vollständig ohne OpenMCI-Diagnose-Runtime funktionieren können.

### CS-37 – Live-I/O-Steuerung

Im temporären Hardware-Testmodus können Ein- und Ausgänge live dargestellt und gesteuert werden.

Digitale Eingänge:

- LOW: grau
- HIGH: rot

Digitale Ausgänge:

- Interaktiv über die Benutzeroberfläche schaltbar

Analoge Eingänge:

- Numerische Live-Anzeige
- Auflösung entsprechend der tatsächlichen Hardwarekonfiguration

PWM-Ausgänge:

- Einstellung des Duty Cycles beziehungsweise des numerischen PWM-Werts

Echte DAC-Ausgänge:

- Numerische Einstellung des Ausgangswerts, sofern die Hardware dies unterstützt

In der regulären Firmware kann bei aktivierter Diagnose ein abgesicherter Forcing-Modus vorgesehen werden.

Dabei sind insbesondere sichere Freigaben, Zeitbegrenzungen, definierte Rückfallzustände und eine klare Anzeige aktiver Überschreibungen erforderlich.

Physische Eingänge können nicht beliebig elektrisch überschrieben werden. Das Forcing von Eingangswerten bezieht sich auf eine unterstützte softwareseitige Übersteuerung.

Vor dem Aufspielen temporärer Test-Firmware ist sicherzustellen, dass die bisherige Anwendungsfirmware wiederhergestellt werden kann, sofern sie verfügbar ist.

### CS-38 – Virtuelle Simulation

Programme sollen langfristig auch ohne angeschlossene Hardware getestet werden können.

Unterstützung von:

- Virtuellen Ein- und Ausgängen
- Simulierten Eingangssignalen
- Virtuellen Ausgangszuständen
- Unterstützten Programmabläufen

Die Simulation muss ihre technischen Einschränkungen transparent darstellen.

Nicht jede Bibliothek, jedes Peripheriemodul und jedes Echtzeitverhalten lässt sich vollständig simulieren.

Virtuelle Simulation und reale Hardwarediagnose sind klar voneinander zu unterscheiden.

### CS-39 – Professionelles Debugging

Neben seriellen Debug-Ausgaben wird hardwaregestütztes Debugging unterstützt.

Je nach Zielhardware:

- JTAG
- Breakpoints
- Einzelschritte
- Call Stack
- Variablenüberwachung
- Speicheransicht
- Registeransicht

Die Funktionen sollen über geeignete bestehende Debugging-Werkzeuge und Schnittstellen integriert werden.

### CS-40 – Signalrekorder

Integration eines leistungsfähigen Messdaten- und Signalrekorders.

Unterstützung von:

- Live-Diagrammen
- Digitalen Signalen
- Analogen Signalen
- Variablenverläufen
- Mehreren Messkanälen
- Datenaufzeichnung
- Triggern
- Historischen Messdaten
- CSV-Export

Abtastraten und tatsächlich erreichbare Zeitauflösungen müssen hardware- und kommunikationsabhängig behandelt werden.

## Bereich 9 – Benutzeroberfläche und Erweiterbarkeit

### CS-41 – Modularer Arbeitsbereich

Die Benutzeroberfläche besteht aus flexibel organisierbaren Arbeitsbereichen.

Unterstützung von:

- Verschiebbaren Fenstern
- Skalierbaren Fenstern
- Abdockbaren Fenstern
- Mehrmonitorbetrieb
- Speicherbaren Layouts
- Wiederherstellbaren Arbeitsbereichen

Der Benutzer kann unterschiedliche Layouts für Programmierung, Hardwarekonfiguration und Diagnose verwenden.

### CS-42 – Plugin-System

Offene und dokumentierte Erweiterungsschnittstelle für eigene und communitybasierte Plugins.

Plugins sollen zukünftig beispielsweise zusätzliche Werkzeuge, Hardware-Unterstützung und Diagnosefunktionen bereitstellen können.

Die Plugin-Schnittstelle muss versionierbar sein und Sicherheitsaspekte berücksichtigen.

### CS-43 – Vorlagenbibliothek

Wiederverwendbare Vorlagen für:

- Projekte
- Tasks
- Funktionen
- Hardwarekonfigurationen
- Programmstrukturen

Unterstützung eigener und communitybasierter Vorlagen.

### CS-44 – Mehrsprachigkeit

Primär unterstützte Sprachen:

- Deutsch
- Englisch

Die Übersetzungsarchitektur soll weitere Sprachen ermöglichen.

Texte sind möglichst zentral zu verwalten und nicht unkontrolliert in UI-Komponenten fest einzubauen.

### CS-45 – Automatische Projektdokumentation

OpenMCI kann technische Projektdokumentationen automatisch aus vorhandenen Projektinformationen erstellen.

Dokumentierbare Inhalte:

- Projektstruktur
- Mikrocontroller
- Physische Geräte
- Pinbelegungen
- Schnittstellen
- Kommunikationsbeziehungen
- FreeRTOS-Tasks
- Variablen
- Firmware-Versionen
- Bibliotheken
- Build-Konfigurationen

Manuelle Ergänzungen müssen möglich sein.

## Bereich 10 – Open Source, Datenschutz und Weiterentwicklung

### CS-46 – Open-Source-Lizenz

OpenMCI wird unter der GNU General Public License, Version 3 oder später (GPL-3.0-or-later), veröffentlicht.

Private und kommerzielle Nutzung sind im Rahmen dieser Lizenz zulässig.

Wer eine veränderte Fassung weitergibt, muss ihren Quellcode unter derselben Lizenz zugänglich machen. Proprietäre Weiterentwicklungen sind damit ausgeschlossen.

Lizenzen sämtlicher eingebundener Abhängigkeiten müssen separat geprüft und berücksichtigt werden.

### CS-47 – Offline-Fähigkeit

Sämtliche zentralen Entwicklungsfunktionen müssen offline nutzbar sein, sobald erforderliche Toolchains und Bibliotheken installiert sind.

Internetverbindungen sind nur für optionale Funktionen erforderlich:

- Downloads
- Updates
- GitHub
- Community-Inhalte
- Neue Bibliotheken
- Neue Board-Definitionen

Keine notwendige Cloud-Infrastruktur.

### CS-48 – Datenschutz

- Keine Telemetrie
- Keine Accountpflicht
- Keine automatische Übermittlung von Fehlerberichten
- Keine unnötige Übertragung von Projektinformationen
- Keine KI-Dienste

Fehlerberichte können ausschliesslich bewusst durch den Benutzer übermittelt werden.

### CS-49 – Updates und Releases

Optional integrierter Update-Mechanismus.

Release-Kanäle:

- Stable
- Beta
- Nightly

Manuelle Installation und Aktualisierung müssen weiterhin möglich sein.

Updates sollen nachvollziehbar, überprüfbar und sicher installiert werden können.

### CS-50 – Community-Entwicklung

Langfristige offene Weiterentwicklung über GitHub.

Vorgesehen sind:

- Öffentliches Repository
- Issues
- Pull Requests
- Öffentliche Roadmap
- Contribution Guidelines
- Technische Entwicklerdokumentation
- Community-Board-Definitionen
- Community-Plugins
- Community-Vorlagen

Die abschliessende Qualitätskontrolle und strategische Projektleitung verbleiben beim Projektinhaber.

---

# 4. Übergeordnete Entwicklungsprinzipien

Diese Prinzipien gelten für sämtliche Komponenten von OpenMCI.

## 4.1 Manuelle Kontrolle

Der Entwickler behält jederzeit die vollständige Kontrolle über seinen Quellcode.

Grafische Konfiguratoren sind optionale Werkzeuge und keine Voraussetzung für die Nutzung der IDE.

## 4.2 Schutz bestehender Projekte

Automatische Änderungen dürfen bestehenden Benutzercode nicht unbeabsichtigt überschreiben.

Projektmigrationen müssen nachvollziehbar erfolgen.

## 4.3 Modularität

Systemkomponenten werden möglichst unabhängig entwickelt.

Insbesondere sind folgende Verantwortungsbereiche sinnvoll voneinander zu trennen:

- Benutzeroberfläche
- Projektverwaltung
- Code-Editor
- Board-Bibliothek
- Geräteverwaltung
- Toolchain-Verwaltung
- Bibliotheksverwaltung
- Build-System
- Firmware-Verwaltung
- Codegenerierung
- FreeRTOS-Konfiguration
- Hardwarekommunikation
- Diagnose-Runtime
- Simulation
- Debugging
- Plugin-System
- Dokumentation
- Updates

Dies beschreibt logische Verantwortungsbereiche und verlangt nicht zwingend eine bestimmte Anzahl an Prozessen oder eine vollständige Neustrukturierung der bestehenden Anwendung.

## 4.4 Performance

OpenMCI soll auch bei grossen Projekten reaktionsschnell bleiben.

Zeitaufwendige Prozesse dürfen die Benutzeroberfläche nicht blockieren.

Dazu gehören insbesondere:

- Kompilieren
- Bibliotheksdownloads
- Firmware-Übertragung
- Geräteabfragen
- Quellcode-Analyse
- Live-Datenerfassung

## 4.5 Hardwaregenauigkeit

Hardwarefunktionen dürfen nicht anhand vereinfachter Annahmen implementiert werden.

Chip-, Board- und Framework-Eigenschaften müssen tatsächlich berücksichtigt werden.

Nicht unterstützte Funktionen dürfen nicht als verfügbar dargestellt werden.

## 4.6 Keine unnötigen Abhängigkeiten

Externe Dienste und Abhängigkeiten sind auf das technisch sinnvolle Minimum zu begrenzen.

Bewährte bestehende Open-Source-Werkzeuge sollen verwendet werden, sofern dies gegenüber einer Eigenentwicklung sinnvoller ist.

## 4.7 Zuverlässigkeit

Kritische Operationen müssen sicher und nachvollziehbar ausgeführt werden.

Insbesondere:

- Flashen
- Firmware-Wechsel
- Temporäre Test-Firmware
- Live-Forcing
- Projektmigrationen
- Bibliotheksupdates
- Toolchain-Updates

---

# 5. Ergänzende IDE-Grundfunktionen

Neben den 50 Entscheidungen soll OpenMCI die üblichen Funktionen einer modernen Entwicklungsumgebung unterstützen beziehungsweise bestehende Implementierungen erhalten.

- Syntax-Highlighting
- Autovervollständigung
- Intelligente Code-Navigation
- Gehe zu Deklaration
- Gehe zu Definition
- Verwendungsstellen anzeigen
- Refactoring
- Codeformatierung
- Projektweite Suche
- Suchen und Ersetzen
- Editor-Tabs
- Geteilte Editor-Ansichten
- Integriertes Terminal
- Serieller Monitor
- Serieller Plotter
- Kompilierbare Fehlermeldungen mit Quellcode-Navigation
- Flash- und RAM-Auslastungsanzeige
- Build-Cache
- Clean Build
- Partitionsverwaltung
- Flash-Konfiguration
- PSRAM-Konfiguration

Vorhandene Funktionen sind zu prüfen und nicht unnötig erneut zu implementieren.

---

# 6. Empfohlene Entwicklungsprioritäten

Die folgende Priorisierung beschreibt das Endziel. Sie ist mit dem tatsächlich vorhandenen Entwicklungsstand abzugleichen.

## P0 – Stabilität und technische Grundlage

- Bestehende Architektur analysieren
- Bestehende Funktionen stabilisieren
- Projekt- und Datenstruktur absichern
- Compiler und Toolchains
- USB-Flashing
- Code-Editor
- Bibliotheksverwaltung
- Board- und Geräteverwaltung

## P1 – Zentrale Alleinstellungsmerkmale

- Interaktive Board-Darstellungen
- Grafische Pin-Konfiguration
- Hardwarevalidierung
- FreeRTOS-Task-Verwaltung
- Variablenübersicht
- Schnittstellen-Konfigurator
- Temporäre Hardware-Test-Firmware
- Live-I/O-Steuerung
- Optionale Diagnose-Runtime

## P2 – Professionelle Entwicklungsfunktionen

- Firmware-Historie
- Mehrere Build-Profile
- Parallele Builds
- Erweiterte FreeRTOS-Diagnose
- ESP-NOW-Netzwerkeditor
- JTAG-Debugging
- Signalrekorder
- Automatische Projektdokumentation

## P3 – Erweiterbarkeit und Benutzerkomfort

- Mehrmonitorbetrieb
- Abdockbare Fenster
- Benutzerdefinierte Layouts
- Plugin-System
- Vorlagenbibliothek
- Mehrsprachigkeit
- Update-System

## P4 – Langfristige Erweiterungen

- OTA-Updates
- Sensor- und Aktor-Konfigurator
- Grafische Programmierung nach Siemens-LOGO!-Vorbild
- Erweiterte virtuelle Simulation
- Weitere Mikrocontroller-Architekturen
- MicroPython
- Rust
- Linux und macOS
- Ausbau der Open-Source-Community

Bereits vorhandene Funktionen werden unabhängig von ihrer hier genannten Priorität erhalten und sinnvoll weiterentwickelt.

---

# 7. Konkreter Auftrag an Codex

Erstelle zunächst einen vollständigen Soll-Ist-Abgleich des bestehenden Projekts anhand der Anforderungen CS-01 bis CS-50.

Verwende folgende Statuskategorien:

- IMPLEMENTED – vollständig umgesetzt
- PARTIAL – teilweise umgesetzt
- MISSING – noch nicht umgesetzt
- NEEDS_REWORK – vorhanden, aber inkompatibel mit dem Endziel
- BACKLOG – bewusst für später vorgesehen
- UNVERIFIED – Implementierungsstand noch nicht ausreichend überprüft

Dokumentiere je Anforderung:

- Anforderungs-ID
- Aktueller Status
- Betroffene Dateien und Komponenten
- Bereits vorhandene Implementierung
- Fehlende Funktionen
- Technische Risiken
- Abhängigkeiten
- Empfohlene Anpassungen
- Priorität
- Abnahmekriterien

Lege diese Informationen in der bestehenden Projektdokumentation ab. Verwende vorhandene Dokumentationsstrukturen, sofern diese geeignet sind.

Falls noch keine geeigneten Dokumente existieren, können folgende Dateien angelegt werden:

- `docs/TARGET_ARCHITECTURE.md`
- `docs/REQUIREMENTS.md`
- `docs/GAP_ANALYSIS.md`
- `docs/ROADMAP.md`
- `docs/DEVELOPMENT_STATUS.md`
- `docs/ARCHITECTURE_DECISIONS.md`

Vermeide widersprüchliche oder redundante Dokumentationen.

Erstelle anschliessend eine konkrete Entwicklungsroadmap, welche ausschliesslich die tatsächlich noch notwendigen Arbeiten berücksichtigt.

Unterteile grössere Änderungen in kleine, überprüfbare Entwicklungspakete.

Für jedes Entwicklungspaket:

1. Bestehende Implementierung prüfen.
2. Technischen Lösungsweg definieren.
3. Änderungen gezielt implementieren.
4. Automatisierte Tests erstellen oder aktualisieren.
5. Bestehende Funktionen auf Regressionen prüfen.
6. Anwendung kompilieren und relevante Funktionen testen.
7. Dokumentation aktualisieren.
8. Entwicklungsstatus aktualisieren.
9. Änderungen nachvollziehbar in Git dokumentieren.

Technische Detailentscheidungen, die in diesem Dokument nicht ausdrücklich festgelegt wurden, dürfen nach fachlichem Ermessen getroffen werden, sofern sie mit der Zielarchitektur vereinbar sind.

Grundlegende Architekturwechsel, destruktive Migrationen und Änderungen, die bestehende Projekte inkompatibel machen könnten, sind vor der Umsetzung mit dem Projektinhaber abzustimmen.

**Das bestehende OpenMCI ist die Ausgangsbasis. Dieses Dokument ist das Endziel. Die Aufgabe besteht darin, die Differenz zwischen beiden systematisch, effizient und ohne unnötige Neuentwicklung zu schliessen.**