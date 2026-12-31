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
export function usbMac(port: SerialPort) {
  const mac = hex(port.properties.serialNumber);
  return portKind(port) === "chip" && mac.length === 12 ? mac : "";
}

/** Known USB-to-serial converter chips: WCH (CH340/CH343), Silicon Labs (CP210x), FTDI, Prolific. */
const bridgeVendors = ["1a86", "10c4", "0403", "067b"];

/**
 * Boards such as the Waveshare ESP32-S3 show up twice: once through the USB port built into the
 * ESP chip ("chip") and once through a separate USB-to-serial converter ("bridge").
 */
export function portKind(port: SerialPort): "chip" | "bridge" | "" {
  const vid = (port.properties.vid ?? "").trim().toLowerCase().replace(/^0x/, "").padStart(4, "0");
  return vid === "303a" ? "chip" : bridgeVendors.includes(vid) ? "bridge" : "";
}

export type PortPair = { monitor: SerialPort; flash: SerialPort; /** Known from "My devices" rather than from the shared USB hub. */ registered: boolean };

/**
 * Finds boards that show up with two ports. Either both ports belong to the same registered
 * device, or they are the only two on one USB hub: such boards carry a small hub of their own.
 * @param serialOnChip the sketch sends Serial through the USB port of the chip (CDCOnBoot)
 */
export function portPairs(ports: SerialPort[], uidOf: (port: SerialPort) => string | undefined, serialOnChip = false): PortPair[] {
  const groups = (key: (port: SerialPort) => string | undefined) => {
    const found = new Map<string, SerialPort[]>();
    for (const port of ports) {
      const name = key(port);
      if (name) found.set(name, [...(found.get(name) ?? []), port]);
    }
    return [...found.values()].filter(group => group.length === 2);
  };
  const pairs: PortPair[] = [];
  const add = (group: SerialPort[], registered: boolean) => {
    const chip = group.find(port => portKind(port) === "chip"), bridge = group.find(port => portKind(port) === "bridge");
    if (!chip || !bridge || pairs.some(pair => group.includes(pair.monitor) || group.includes(pair.flash))) return;
    const [first, second] = [uidOf(chip), uidOf(bridge)];
    if (first && second && first !== second) return;
    pairs.push(serialOnChip ? { monitor: chip, flash: bridge, registered } : { monitor: bridge, flash: chip, registered });
  };
  groups(uidOf).forEach(group => add(group, true));
  groups(port => port.properties.usbHub).forEach(group => add(group, false));
  return pairs;
}

/** Whether Serial of an Arduino sketch leaves through the USB port of the chip itself. */
export const serialOnChip = (fqbn: string, options: Record<string, string> = {}) =>
  (options.CDCOnBoot ?? /[:,]CDCOnBoot=(\w+)/.exec(fqbn)?.[1]) === "cdc";

/** The only port among these that leads straight into an ESP chip, if there is exactly one. */
export function chipPort(ports: SerialPort[]) {
  const direct = ports.filter(port => portKind(port) === "chip");
  return direct.length === 1 ? direct[0] : undefined;
}

export function matchDevice(port: SerialPort, ports: SerialPort[], devices: Device[]) {
  const key = usbKey(port);
  if (!key || ports.filter(entry => usbKey(entry) === key).length !== 1) return undefined;
  // The MAC is burnt into the chip and unique, so it decides before the saved USB identity.
  const byMac = devicesWithMac(usbMac(port), devices);
  if (byMac.length) return byMac.length === 1 ? byMac[0] : undefined;
  const matches = devices.filter(device => deviceHasUsbKey(device, key));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Registered devices that carry this MAC in any of their address fields. On an ESP32 the base MAC
 * is also the Wi-Fi station MAC, so a device registered with only that one is still found.
 */
export function devicesWithMac(mac: string | undefined, devices: Device[]) {
  const wanted = hex(mac);
  if (wanted.length !== 12) return [];
  return devices.filter(device =>
    [device.baseMac, device.stationMac, device.apMac, device.bluetoothMac].some(saved => hex(saved) === wanted));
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
  // One board with two ports: take the ESP chip itself, not its USB-to-serial converter.
  const direct = chipPort(ports);
  if (direct && ports.every(port => port === direct || portKind(port) === "bridge")) return direct;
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
