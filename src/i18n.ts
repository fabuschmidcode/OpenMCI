// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Texts of the frame around all pages in English. German is the source; the pages are in english.ts.

export type Language = "de" | "en";
export const languages: Record<Language, string> = { de: "Deutsch", en: "English" };
const key = "core-studio.language";

export const english: Record<string, string> = {
  "Code-Editor": "Code editor", "Pin-Designer": "Pin designer", "Konfiguration": "Configuration", "Live-Pins": "Live pins", "Projekte": "Projects",
  "Bibliotheken": "Libraries", "Boards": "Boards", "Builds": "Builds", "Git": "Git", "Meine Geräte": "My devices", "Erweiterungen": "Extensions", "Über OpenMCI": "About OpenMCI", "Einstellungen": "Settings",
  "Bereiche": "Areas", "Verbindung ein-/ausblenden": "Show or hide connection",
  "Kompilieren": "Compile", "Hochladen": "Upload", "Kompilieren und hochladen": "Compile and upload",
  "Ungespeicherte Änderungen": "Unsaved changes", "ungespeichert": "unsaved", "Diesem Sketch zugeordneter ESP": "ESP assigned to this sketch",
  "Neuer Sketch oder neues Projekt": "New sketch or project", "Neuer Sketch": "New sketch", "Projekte öffnen": "Open projects", "Speichern": "Save",
  "Helles Design": "Light theme", "Dunkles Design": "Dark theme", "Zu hellem Design wechseln": "Switch to light theme", "Zu dunklem Design wechseln": "Switch to dark theme",
  "Öffne zuerst einen Sketch": "Open a sketch first", "Wähle zuerst ein Board": "Choose a board first", "Wähle zuerst links einen USB-Port": "Choose a USB port on the left first",
  "Beende zuerst den Live-Test": "Stop the live test first", "Trenne zuerst die USB-Verbindung": "Disconnect USB first", "Gerät und Sketch haben verschiedene Boardprofile": "Device and sketch have different board profiles",
  "erkannt": "detected", "falscher ESP am Port": "wrong ESP on this port", "nicht angeschlossen": "not connected", "an anderem Port": "on another port",
  "Board wählen": "Choose board", "USB-Port wählen": "Choose USB port", "Kein Port": "No port", "verbunden": "connected", "Zugeordneter ESP": "Assigned ESP", "Probleme anzeigen": "Show problems",
  "Ausgabe": "Output", "Probleme": "Problems", "Seriell": "Serial", "Plotter": "Plotter", "Suche": "Search", "Ausgabe-Panel": "Output panel", "Panelhöhe ändern": "Resize panel",
  "Baudrate": "Baud rate", "Kein Board gewählt": "No board chosen", "Leeren": "Clear", "Diagnosezeilen": "Diagnostic lines", "Panel einklappen": "Collapse panel", "Panel ausklappen": "Expand panel",
  "Keine Probleme im Sketch.": "No problems in the sketch.",
  "Warte auf serielle Daten …": "Waiting for serial data …", "Wähle links einen USB-Port und klicke auf «Verbinden».": "Choose a USB port on the left and click “Connect”.",
  "Zeilen, mit denen Pins und Tasks an OpenMCI gemeldet werden": "Lines that report pins and tasks to OpenMCI",
  "Am gewählten Port erkannt": "Detected on the chosen port", "Am Port steckt ein anderer ESP": "Another ESP is on this port", "Nicht angeschlossen": "Not connected",
  "An einem anderen Port erkannt": "Detected on another port", "Kein fester ESP": "No fixed ESP", "Verbindung": "Connection", "USB-Port": "USB port", "Port wählen": "Choose port",
  "Kein Port gefunden": "No port found", "Ports neu suchen": "Search ports again", "Trennen": "Disconnect", "Verbinden": "Connect", "Serieller Monitor": "Serial monitor",
  "Monitor": "Monitor", "Board für diesen Sketch wählen": "Choose the board for this sketch", "Dieser ESP gehört fest zum geöffneten Sketch": "This ESP belongs to the open sketch",
  "Unbekanntes Gerät": "Unknown device", "Gerät am Port zuordnen": "Assign device on port",
  "Willkommen bei OpenMCI": "Welcome to OpenMCI", "Zum Kompilieren fehlen noch Werkzeuge. Die Einrichtung läuft einmal und braucht Internet.": "Some tools for compiling are missing. The setup runs once and needs internet access.",
  "Werkzeuge einrichten": "Set up tools", "Mach bei einem Projekt weiter oder lege ein neues an.": "Continue with a project or create a new one.",
  "Lege dein erstes Projekt an. OpenMCI kümmert sich um die Ablage.": "Create your first project. OpenMCI takes care of the files.", "Noch kein Sketch": "No sketch yet",
  "Neues Projekt": "New project", "Alle Projekte": "All projects", "Datei von diesem PC öffnen": "Open a file from this PC", "Neues ESP-IDF-Projekt": "New ESP-IDF project", "Werkzeuge": "Tools",
  "In eigenem Fenster zeigen": "Show in its own window", "Zurück ins Hauptfenster": "Back to the main window",
  "Simulator": "Simulator", "läuft": "running", "Ohne Board ausprobieren: läuft im Simulator auf diesem PC": "Try it without a board: runs in the simulator on this PC",
  "Der Simulator kennt nur ESP32, ESP32-S3 und ESP32-C3": "The simulator only knows ESP32, ESP32-S3 and ESP32-C3", "Es läuft gerade ein anderer Vorgang": "Something else is running right now",
  "Mit dem Simulator läuft dein Programm auf diesem PC, ganz ohne Board. Er stammt von Espressif und muss einmal heruntergeladen werden.": "The simulator runs your program on this PC, without any board. It comes from Espressif and has to be downloaded once.",
  "Simulator herunterladen": "Download simulator", "Wird geladen": "Downloading", "Stoppen": "Stop", "Starten": "Start", "Programm läuft im Simulator": "Program is running in the simulator",
  "WLAN, Bluetooth und angeschlossene Bauteile gibt es im Simulator nicht.": "The simulator has no Wi-Fi, no Bluetooth and no connected parts.",
  "Flashen": "Flash", "Ein Board mit zwei Anschlüssen": "One board with two ports", "Beide Anschlüsse gehören zum selben registrierten Gerät": "Both ports belong to the same registered device",
  "Erkannt, weil beide am selben USB-Hub hängen. An einem externen Hub können es auch zwei Boards sein.": "Detected because both are on the same USB hub. On an external hub these can also be two boards.",
  "Dieses Board hat zwei Anschlüsse. Den seriellen Monitor bekommst du meist über": "This board has two ports. The serial monitor usually works through",
  "Befehl an das Board senden": "Send a command to the board", "Befehl eingeben und mit Enter senden": "Type a command and press Enter to send", "Zum Senden zuerst verbinden": "Connect first to send",
  "Zeilenende": "Line ending", "Was nach dem Befehl mitgeschickt wird": "What is sent after the command", "Kein Zeilenende": "No line ending", "Neue Zeile (NL)": "New line (NL)",
  "Wagenrücklauf (CR)": "Carriage return (CR)", "NL und CR": "NL and CR", "Automatisch scrollen": "Autoscroll", "Springt bei neuen Zeilen ans Ende. Hochscrollen schaltet es aus.": "Jumps to the end on new lines. Scrolling up turns it off.",
  "Uhrzeit": "Time", "Zeigt vor jeder Zeile, wann sie am PC angekommen ist": "Shows in front of each line when it reached the PC",
  "An das Programm senden": "Send to the program", "Senden": "Send", "Pins": "Pins", "Umschalten": "Toggle",
  "Ausgang": "Output", "PWM": "PWM", "DAC": "DAC", "Eingang": "Input", "Eingang, Pull-up": "Input, pull-up", "Eingang, Pull-down": "Input, pull-down", "Analog": "Analog",
  "Schreibhilfe": "Code help", "Schreibhilfe einrichten": "Set up code help", "Schreibhilfe wird vorbereitet": "Preparing code help", "Schreibhilfe nicht bereit": "Code help not ready",
  "Vorschläge beim Schreiben, Erklärungen und Fehler": "Suggestions while typing, explanations and errors", "Code ordnen": "Tidy up code", "Code geordnet": "Code tidied up", "Der Code ist schon geordnet": "The code is already tidy",
  "Dafür ist keine Definition bekannt": "No definition is known for that", "Definiert in": "Defined in", "Zeile": "line", "Neuer Name": "New name", "Umbenennen": "Rename", "Umbenannt in": "Renamed to",
  "Ein Name besteht aus Buchstaben, Ziffern und _ und beginnt nicht mit einer Ziffer": "A name consists of letters, digits and _ and does not start with a digit",
  "Das lässt sich nicht umbenennen": "That cannot be renamed", "Der Name kommt auch in Dateien vor, die nicht offen sind. Öffne sie zuerst.": "The name is also used in files that are not open. Open them first.",
  "Tastenkürzel": "Keyboard shortcuts", "Überall": "Everywhere", "Im Code-Editor": "In the code editor", "Mit Schreibhilfe": "With code help", "Im ganzen Projekt suchen": "Search the whole project",
  "Unteres Feld ein-/ausklappen": "Expand or collapse bottom panel", "Rückgängig": "Undo", "Wiederholen": "Redo", "In der Datei suchen und ersetzen": "Find and replace in the file", "Vorschläge öffnen": "Open suggestions",
  "Zeile ein-/auskommentieren": "Comment or uncomment line", "Nächste gleiche Stelle mit auswählen": "Also select the next match", "Zeile verschieben": "Move line", "Zeile verdoppeln": "Duplicate line", "Zeile löschen": "Delete line",
  "Einrücken und ausrücken": "Indent and outdent", "Zur Definition springen (auch Ctrl+Klick)": "Go to definition (also Ctrl+click)", "Steuerung beenden": "Stop control",
  "Sprache": "Language", "Fenster-Layouts": "Window layouts",
};

let current: Language = "de";
try {
  if (localStorage.getItem(key) === "en") current = "en";
} catch {
  // Tests run without a browser.
}

export const language = () => current;
export function setLanguage(next: Language) {
  current = next;
  document.documentElement.lang = next;
  localStorage.setItem(key, next);
}

/** Text in the chosen language; what is not translated yet stays German. */
export const t = (german: string) => current === "en" ? english[german] ?? german : german;
