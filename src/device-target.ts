// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Decides which USB port belongs to the ESP that a sketch is assigned to.
// Pure logic, so it can be tested without React or Tauri.

export type PortCheck =
  /** The sketch has no assigned ESP: the user picks any port. */
  | { state: "free" }
  /** The selected port is the assigned ESP. */
  | { state: "ok"; address: string }
  /** The assigned ESP is connected, but on a port other than the selected one. */
  | { state: "switch"; address: string }
  /** The selected port is a different, registered ESP. */
  | { state: "wrong"; address: string; found: string }
  /** The assigned ESP is not recognized on any port. */
  | { state: "missing"; address?: string };

/**
 * @param wanted   uid of the assigned device, or "" / undefined
 * @param selected address of the currently selected port, or ""
 * @param ports    addresses of all current ports
 * @param uidAt    uid of the registered device recognized on a port, if any
 */
export function checkTargetPort(
  wanted: string | undefined,
  selected: string,
  ports: string[],
  uidAt: (address: string) => string | undefined,
): PortCheck {
  if (!wanted) return { state: "free" };
  const matches = ports.filter(address => uidAt(address) === wanted);
  if (matches.includes(selected)) return { state: "ok", address: selected };
  if (matches.length === 1) return { state: "switch", address: matches[0] };
  const found = selected && ports.includes(selected) ? uidAt(selected) : undefined;
  if (found) return { state: "wrong", address: selected, found };
  return { state: "missing", address: selected && ports.includes(selected) ? selected : undefined };
}

type Captioned = { name: string; id: string };

/** Short label text for an assigned device, e.g. "ESP-Now TX (TX-01)". */
export function deviceCaption(device: Captioned | undefined) {
  if (!device) return "";
  return device.id ? `${device.name} (${device.id})` : device.name;
}

/**
 * Warning for the upload confirmation when the port does not hold the ESP of this sketch.
 * Empty when nothing speaks against the upload. Applies to every framework.
 * @param found    registered device at the selected port (state "wrong")
 * @param assigned device the sketch is bound to
 */
export function uploadWarning(check: PortCheck, found: Captioned | undefined, assigned: Captioned | undefined) {
  const wanted = deviceCaption(assigned) || "unbekannt";
  if (check.state === "wrong") {
    return `ACHTUNG: Am Port steckt «${deviceCaption(found) || "ein anderes Gerät"}», diesem Sketch ist aber «${wanted}» zugeordnet.`;
  }
  if (check.state === "missing") return `ACHTUNG: Der zugeordnete ESP «${wanted}» wurde an keinem Port erkannt.`;
  return "";
}
