// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// ESP-NOW connections between registered devices and the header generated from them.
import { generatedMark } from "./generator.ts";

export type Peer = { name: string; mac: string };

const macPattern = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i;

/** C++ name of a peer: letters and digits only, so device names may contain anything. */
export function peerName(name: string) {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "ESP";
  return /^[0-9]/.test(plain) ? `ESP_${plain}` : plain;
}

export function checkPeers(peers: Peer[]): string[] {
  const errors = peers.flatMap(peer => macPattern.test(peer.mac) ? [] : [`«${peer.name}» hat keine Station-MAC. Lies sie unter «Meine Geräte» aus.`]);
  const names = peers.map(peer => peerName(peer.name));
  if (new Set(names).size !== names.length) errors.push("Zwei Geräte ergeben denselben C++-Namen. Benenne eines um.");
  const macs = peers.map(peer => peer.mac.toUpperCase());
  if (new Set(macs).size !== macs.length) errors.push("Zwei Geräte haben dieselbe MAC-Adresse.");
  // Six unencrypted and encrypted peers together are always safe; 20 is the limit of ESP-NOW.
  if (peers.length > 20) errors.push("ESP-NOW kann höchstens 20 Gegenstellen verwalten.");
  return errors;
}

/** Content of `core_studio_espnow.h`; empty without peers. */
export function espNowCode(peers: Peer[]): string {
  if (!peers.length) return "";
  const entries = peers.map(peer => ({ name: peerName(peer.name), label: peer.name, bytes: peer.mac.split(":").map(part => `0x${part.toUpperCase()}`).join(", ") }));
  return [generatedMark, "// ESP-NOW: Gegenstellen, Senden und Empfangen.", "#pragma once", "#include <Arduino.h>", "#include <WiFi.h>", "#include <esp_now.h>", "#include <cstring>", "",
    "namespace core_studio_espnow {",
    ...entries.map(peer => `inline const uint8_t ${peer.name}[6] = {${peer.bytes}};`),
    `inline const uint8_t *const peers[] = {${entries.map(peer => peer.name).join(", ")}};`,
    "",
    "using Receiver = void (*)(const uint8_t *mac, const uint8_t *data, int length);",
    "inline Receiver receiver = nullptr;",
    "// Deine Funktion für empfangene Daten. Sie läuft im WLAN-Task, darum kurz halten.",
    "inline void onReceive(Receiver callback) { receiver = callback; }",
    "inline bool isFrom(const uint8_t *mac, const uint8_t *peer) { return memcmp(mac, peer, 6) == 0; }",
    "",
    "template <typename T> bool send(const uint8_t *peer, const T &value) {",
    "  static_assert(sizeof(T) <= ESP_NOW_MAX_DATA_LEN, \"Höchstens 250 Byte pro Nachricht\");",
    "  return esp_now_send(peer, reinterpret_cast<const uint8_t *>(&value), sizeof(T)) == ESP_OK;",
    "}",
    "template <typename T> bool sendAll(const T &value) {",
    "  bool ok = true;",
    "  for (auto *peer : peers) ok = send(peer, value) && ok;",
    "  return ok;",
    "}",
    "",
    "inline void received(const esp_now_recv_info_t *info, const uint8_t *data, int length) {",
    "  if (receiver) receiver(info->src_addr, data, length);",
    "}",
    "",
    "inline bool begin() {",
    "  static bool started = false;",
    "  if (started) return true;",
    "  started = true;",
    "  if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA);",
    "  if (esp_now_init() != ESP_OK || esp_now_register_recv_cb(received) != ESP_OK) return false;",
    "  bool ok = true;",
    "  for (auto *mac : peers) {",
    "    esp_now_peer_info_t peer = {};",
    "    memcpy(peer.peer_addr, mac, 6);",
    "    ok = esp_now_add_peer(&peer) == ESP_OK && ok;",
    "  }",
    "  return ok;",
    "}", "}", ""].join("\n");
}
