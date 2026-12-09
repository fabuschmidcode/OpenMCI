// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Update over Wi-Fi: the header that lets a program receive one.

/** File with name and password of the Wi-Fi. It belongs to the user and stays out of Git. */
export const secretsFile = "wlan_geheim.h";

/** Content of `core_studio_ota.h`; empty while it is switched off. */
export function otaCode(on: boolean, mark: string): string {
  if (!on) return "";
  return [mark, "#pragma once", "#include <Arduino.h>", "#include <ArduinoOTA.h>", "#include <WiFi.h>", `#include "${secretsFile}"`, "",
    `static_assert(sizeof(UPDATE_PASSWORT) > 8, "Trage in ${secretsFile} ein UPDATE_PASSWORT mit mindestens 8 Zeichen ein.");`, "",
    "namespace core_studio_ota {",
    "inline void run(void *) {",
    "  // Ohne WLAN_NAME stellt dein Programm die Verbindung selbst her.",
    "  if (sizeof(WLAN_NAME) > 1) {",
    "    WiFi.mode(static_cast<wifi_mode_t>(WiFi.getMode() | WIFI_STA));",
    "    WiFi.begin(WLAN_NAME, WLAN_PASSWORT);",
    "  }",
    "  while (WiFi.status() != WL_CONNECTED) vTaskDelay(pdMS_TO_TICKS(500));",
    "  Serial.print(\"Update über WLAN bereit: \");",
    "  Serial.println(WiFi.localIP());",
    "  ArduinoOTA.setPassword(UPDATE_PASSWORT);",
    "  ArduinoOTA.begin();",
    "  for (;;) {",
    "    ArduinoOTA.handle();",
    "    vTaskDelay(pdMS_TO_TICKS(50));",
    "  }",
    "}",
    "// Läuft neben dem Programm her. OpenMCI ruft das am Anfang von setup() auf.",
    "inline void begin() {",
    "  static bool started = false;",
    "  if (!started) started = xTaskCreate(run, \"wlan_update\", 8192, nullptr, 1, nullptr) == pdPASS;",
    "}", "}", ""].join("\n");
}

/** An IP address or a name in the home network. */
export const validAddress = (address: string) => /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/.test(address);
