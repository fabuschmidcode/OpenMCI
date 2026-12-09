// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Templates that come with OpenMCI. Extensions and the user can add more.
import { emptyGenerator } from "./generator.ts";
import type { Template } from "./extensions.ts";

const task = (name: string, period: number) => ({ name, kind: "cyclic", period, priority: 1, stack: 4096, core: -1, watchdog: false, autostart: true });

export const builtInTemplates: Template[] = [
  { name: "Blinken ohne Warten", description: "LED blinkt, ohne das Programm mit delay() anzuhalten", source: `// LED blinkt, ohne das Programm anzuhalten.
const int LED = 2;                  // Pin der LED
const unsigned long TAKT = 500;     // Millisekunden

unsigned long zuletzt = 0;
bool an = false;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  if (millis() - zuletzt >= TAKT) {
    zuletzt += TAKT;
    an = !an;
    digitalWrite(LED, an ? HIGH : LOW);
  }
  // Hier kann dein Programm weiterarbeiten.
}
` },
  { name: "Taster entprellen", description: "Erkennt jeden Tastendruck genau einmal", source: `// Taster zwischen Pin und GND. Jeder Druck zählt genau einmal.
const int TASTER = 2;
const unsigned long PRELLZEIT = 30; // Millisekunden

bool letzter = HIGH;
bool stabil = HIGH;
unsigned long wechsel = 0;
int zaehler = 0;

void setup() {
  Serial.begin(115200);
  pinMode(TASTER, INPUT_PULLUP);
}

void loop() {
  bool jetzt = digitalRead(TASTER);
  if (jetzt != letzter) {
    letzter = jetzt;
    wechsel = millis();
  }
  if (jetzt != stabil && millis() - wechsel > PRELLZEIT) {
    stabil = jetzt;
    if (stabil == LOW) {
      zaehler++;
      Serial.print("Gedrueckt: ");
      Serial.println(zaehler);
    }
  }
}
` },
  { name: "Messwerte für den Plotter", description: "Gibt einen Analogwert so aus, dass ihn der Plotter zeichnet", source: `// Zeichnet einen Analogwert. Oeffne unten den Reiter «Plotter».
const int SENSOR = A0;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int wert = analogRead(SENSOR);
  static float mittel = wert;
  mittel += (wert - mittel) * 0.1;
  Serial.print("wert:");
  Serial.print(wert);
  Serial.print(",mittel:");
  Serial.println(mittel);
  delay(50);
}
` },
  { name: "Zyklische Tasks", description: "Zwei Funktionen laufen in festem Takt. Einstellbar unter «Konfiguration»", generator: { ...emptyGenerator, tasks: [task("schnell", 10), task("langsam", 1000)] }, source: `// OpenMCI ruft die beiden Funktionen im Takt auf.
// Den Takt stellst du unter «Konfiguration» › «Tasks» ein.
volatile unsigned long zaehler = 0;

void setup() {
  Serial.begin(115200);
}

void loop() {
}

// Laeuft alle 10 ms
void schnell() {
  zaehler = zaehler + 1;
}

// Laeuft jede Sekunde
void langsam() {
  Serial.println(zaehler);
}
` },
  { name: "ESP-NOW Sender", description: "Funkt jede Sekunde eine Nachricht an alle ESP32 in der Nähe", source: `// Sendet jede Sekunde an alle ESP32 in der Naehe.
#include <WiFi.h>
#include <esp_now.h>

struct Nachricht {
  uint32_t zaehler;
  int wert;
};

const uint8_t ALLE[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
Nachricht nachricht = {};

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) {
    Serial.println("ESP-NOW startet nicht");
    return;
  }
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, ALLE, 6);
  esp_now_add_peer(&peer);
}

void loop() {
  nachricht.zaehler++;
  nachricht.wert = analogRead(A0);
  esp_err_t ergebnis = esp_now_send(ALLE, reinterpret_cast<const uint8_t *>(&nachricht), sizeof(nachricht));
  Serial.println(ergebnis == ESP_OK ? "Gesendet" : "Fehler beim Senden");
  delay(1000);
}
` },
  { name: "ESP-NOW Empfänger", description: "Zeigt die Nachrichten vom ESP-NOW Sender", source: `// Zeigt Nachrichten der Vorlage «ESP-NOW Sender».
#include <WiFi.h>
#include <esp_now.h>

struct Nachricht {
  uint32_t zaehler;
  int wert;
};

Nachricht empfangen = {};
volatile bool neu = false;

// Laeuft im WLAN-Task, darum nur kopieren.
void beiEmpfang(const esp_now_recv_info_t *info, const uint8_t *daten, int laenge) {
  if (laenge != sizeof(Nachricht)) return;
  memcpy(&empfangen, daten, sizeof(empfangen));
  neu = true;
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK || esp_now_register_recv_cb(beiEmpfang) != ESP_OK) {
    Serial.println("ESP-NOW startet nicht");
  }
}

void loop() {
  if (!neu) return;
  neu = false;
  Serial.printf("Nachricht %lu, Wert %d\\n", static_cast<unsigned long>(empfangen.zaehler), empfangen.wert);
}
` },
];
