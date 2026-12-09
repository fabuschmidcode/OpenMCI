// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Device, SerialPort } from "./devices";

export function usbKey(port: SerialPort) {
  const { vid, pid, serialNumber } = port.properties;
  return vid && pid && serialNumber?.trim() ? canonicalUsbKey(`${vid}:${pid}:${serialNumber}`) : "";
}

function canonicalUsbKey(key: string | undefined) {
  return (key ?? "").trim().toLowerCase().replace(/^(?:0x)?([a-f0-9]{1,4}):(?:0x)?([a-f0-9]{1,4}):\s*/,
    (_, vid: string, pid: string) => `${vid.padStart(4, "0")}:${pid.padStart(4, "0")}:`);
}

export function deviceHasUsbKey(device: Device, key: string) {
  return !!key && [device.usbKey, ...(device.usbAliases ?? [])].some(saved => canonicalUsbKey(saved) === key);
}

const hex = (text: string | undefined) => (text ?? "").toLowerCase().replace(/[^a-f0-9]/g, "");

/**
 * Espressif's built-in USB port (VID 303A) reports the base MAC of the chip as its USB serial
 * number. That recognizes a registered ESP even if its USB port was never linked to it.
 */
function usbMac(port: SerialPort) {
  const { vid, serialNumber } = port.properties;
  const mac = hex(serialNumber);
  return hex(vid).replace(/^0x?/, "").padStart(4, "0") === "303a" && mac.length === 12 ? mac : "";
}

export function matchDevice(port: SerialPort, ports: SerialPort[], devices: Device[]) {
  const key = usbKey(port);
  if (!key || ports.filter(entry => usbKey(entry) === key).length !== 1) return undefined;
  const mac = usbMac(port);
  const matches = devices.filter(device => deviceHasUsbKey(device, key) || (!!mac && hex(device.baseMac) === mac));
  return matches.length === 1 ? matches[0] : undefined;
}

export function updateVerifiedDevice(device: Device, port: SerialPort, ports: SerialPort[], devices: Device[]) {
  const key = usbKey(port);
  const owners = devices.filter(entry => entry.uid !== device.uid && deviceHasUsbKey(entry, key));
  if (owners.length) throw new Error("Dieser USB-Anschluss ist bereits einem anderen Gerät zugeordnet.");
  const known = key && ports.filter(entry => usbKey(entry) === key).length === 1;
  if (!known || deviceHasUsbKey(device, key)) return { ...device, lastPort: port.address };
  return device.usbKey
    ? { ...device, lastPort: port.address, usbAliases: [...(device.usbAliases ?? []), key] }
    : { ...device, lastPort: port.address, usbKey: key };
}

export function preferredNewPort(ports: SerialPort[]) {
  if (ports.length === 1) return ports[0];
  const identified = ports.filter(port => {
    const { vid, pid, serialNumber } = port.properties;
    return vid && pid && serialNumber?.trim();
  });
  return identified.length === 1 ? identified[0] : undefined;
}

function fingerprint(port: SerialPort) {
  const { vid, pid, serialNumber } = port.properties;
  return JSON.stringify([port.address, port.protocol_label, usbKey(port) || [vid, pid, serialNumber]]);
}

export function reconcilePorts(previous: SerialPort[], detected: SerialPort[]) {
  const known = new Set(previous.map(fingerprint));
  const retained = new Set<string>();
  const added: string[] = [];
  for (const port of detected) {
    if (known.has(fingerprint(port))) {
      retained.add(port.address);
    } else if (port.properties.vid || port.protocol_label.toUpperCase().includes("USB")) {
      added.push(port.address);
    }
  }
  return { retained, added };
}
