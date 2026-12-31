// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { ask } from "./dialogs";
import { Icon } from "./ui/icons";
import boards from "./boards.json";
import { chipPort, deviceHasUsbKey, devicesWithMac, matchDevice, portKind, portPairs, preferredNewPort, updateVerifiedDevice, usbKey, usbMac } from "./usb-discovery";

export type SerialPort = {
  address: string;
  label: string;
  protocol_label: string;
  properties: Record<string, string>;
};
export type Device = {
  uid: string;
  id: string;
  name: string;
  /** Optional code of up to four characters for small labels. */
  short?: string;
  board: string;
  baseMac: string;
  chip?: string;
  stationMac: string;
  apMac: string;
  bluetoothMac: string;
  usbKey: string;
  usbAliases?: string[];
  lastPort: string;
  notes: string;
};
export type EspIdentity = { mac: string; chip: string | null };
const storageKey = "core-studio.devices.v1";
const macFields = [
  ["baseMac", "Basis-MAC"], ["stationMac", "WLAN-STA-MAC (ESP-NOW)"],
  ["apMac", "WLAN-AP-MAC"], ["bluetoothMac", "Bluetooth-MAC"],
] as const;

function validDevices(devices: unknown): Device[] {
  if (!Array.isArray(devices) || devices.some(entry =>
    !entry || typeof entry.uid !== "string" || typeof entry.id !== "string" || typeof entry.name !== "string" ||
    (entry.usbAliases !== undefined && (!Array.isArray(entry.usbAliases) || entry.usbAliases.some((alias: unknown) => typeof alias !== "string")))
  )) throw new Error("Das Geräteinventar konnte nicht gelesen werden.");
  return devices;
}

/** Older versions kept the inventory only in the WebView storage. */
function loadLegacyDevices(): Device[] {
  const saved = localStorage.getItem(storageKey);
  return saved ? validDevices(JSON.parse(saved)) : [];
}

/**
 * Loads the inventory from `devices.json` in the app data folder.
 * On the first start the old WebView copy is moved into the file once.
 */
export async function loadDevices(): Promise<Device[]> {
  const stored = await invoke<unknown | null>("load_devices");
  if (stored !== null) return validDevices(stored);
  const legacy = loadLegacyDevices();
  await invoke("save_devices", { devices: legacy, original: null });
  return legacy;
}

/** Saves the inventory. `original` is the state this window loaded, to detect changes from elsewhere. */
export async function storeDevices(devices: Device[], original: Device[]) {
  await invoke("save_devices", { devices, original });
  // Keep the WebView copy as a second, read-only backup.
  localStorage.setItem(storageKey, JSON.stringify(devices));
}

export function normalizeMac(value: string) {
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return "";
  if (!/^(?:[0-9A-F]{12}|(?:[0-9A-F]{2}:){5}[0-9A-F]{2}|(?:[0-9A-F]{2}-){5}[0-9A-F]{2})$/.test(trimmed)) return undefined;
  return trimmed.replace(/[:-]/g, "").match(/../g)?.join(":");
}

const kindLabel = { chip: " · direkt am ESP-Chip", bridge: " · USB-Wandler", "": "" };

/** Tells the user why a port was preselected among several new ones. */
function suggestion(port: SerialPort) {
  return portKind(port) === "chip"
    ? "Der direkte Anschluss des ESP-Chips wurde gewählt, nicht der USB-Wandler. Prüfe den Anschluss vor dem Speichern."
    : "Der Port mit USB-Seriennummer wurde vorgeschlagen. Prüfe den Anschluss vor dem Speichern.";
}

function newDevice(board: string): Device {
  return { uid: crypto.randomUUID(), id: "", name: "", board, baseMac: "", stationMac: "",
    apMac: "", bluetoothMac: "", usbKey: "", lastPort: "", notes: "" };
}

export function DeviceInventory({ devices, ports, board, selectedPort, newUsbPorts, dismissUsbPort, discover, probe, save, assign, deviceAt, label }: {
  devices: Device[];
  ports: SerialPort[];
  board: string;
  selectedPort?: SerialPort;
  newUsbPorts: string[];
  dismissUsbPort: (address: string) => void;
  discover: () => Promise<SerialPort[]>;
  probe: (port: SerialPort, board: string, baseline?: string[]) => Promise<EspIdentity | undefined>;
  save: (devices: Device[]) => void;
  assign: (device: Device, port: SerialPort) => void;
  deviceAt: (port: SerialPort) => Device | undefined;
  label: (device: Device) => void;
}) {
  const [draft, setDraft] = useState<Device>();
  const [draftPort, setDraftPort] = useState("");
  const [baseline, setBaseline] = useState<string[]>();
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState("");
  const [watch, setWatch] = useState<{ baseline: string[]; board: string; uid: string }>();
  const [candidates, setCandidates] = useState<string[]>([]);
  const actions = useRef({ discover, probe, devices, recognize, recognizeMac });
  actions.current = { discover, probe, devices, recognize, recognizeMac };
  const probePort = ports.find(entry => entry.address === draftPort);
  const espDevice = boards.find(entry => entry.id === draft?.board)?.fqbn.startsWith("esp32:esp32:");
  const attached = new Map<string, SerialPort>();
  for (const port of ports) {
    const device = deviceAt(port);
    if (device && (!attached.has(device.uid) || selectedPort?.address === port.address)) attached.set(device.uid, port);
  }

  function recognize(device: Device, port: SerialPort, detected: SerialPort[]) {
    const updated = updateVerifiedDevice(device, port, detected, devices);
    if (JSON.stringify(updated) !== JSON.stringify(device)) save(devices.map(entry => entry.uid === device.uid ? updated : entry));
    assign(updated, port);
    setDraft(undefined);
    setWatch(undefined);
    dismissUsbPort(port.address);
    setMessage(`«${device.name}» erkannt und mit ${port.address} verbunden.`);
  }

  function recognizeMac(identity: EspIdentity, port: SerialPort, detected: SerialPort[], draftUid: string) {
    const mac = normalizeMac(identity.mac);
    if (!mac) return false;
    const matches = devicesWithMac(mac, devices);
    if (matches.length > 1) throw new Error("Die Basis-MAC ist mehreren registrierten Geräten zugeordnet.");
    if (!matches.length || matches[0].uid === draftUid) return false;
    recognize(matches[0], port, detected);
    return true;
  }

  function start(device?: Device) {
    setDraft(device ?? newDevice(board));
    setDraftPort(device ? "" : selectedPort?.address ?? "");
    setBaseline(undefined);
    setWatch(undefined);
    setCandidates([]);
    setMessage("");
  }

  /** Starts a registration for this port. The chip's own USB port already tells its base MAC. */
  function register(port: SerialPort) {
    const mac = normalizeMac(usbMac(port));
    start({ ...newDevice(board), baseMac: mac ?? "" });
    setDraftPort(port.address);
    setMessage(mac ? "Direkter Anschluss des ESP-Chips gewählt. Die Basis-MAC stammt aus seiner USB-Seriennummer. Wähle das Boardmodell."
      : "Wähle das Boardmodell. Die Basis-MAC kannst du bei einem ESP32 optional auslesen.");
  }

  function identifyChip() {
    const direct = chipPort(fresh);
    if (direct) register(direct);
    else setMessage(fresh.some(port => portKind(port) === "chip")
      ? "Mehrere ESP-Chips gefunden. Lass nur das neue Board eingesteckt oder wähle den Port von Hand."
      : "Kein direkter ESP-Anschluss gefunden. Dieses Board hat nur einen USB-Wandler, registriere es über diesen Port.");
  }

  async function addDevice() {
    const device = newDevice(board);
    start(device);
    setScanning(true);
    setMessage("Vorhandene USB-Ports werden erfasst. Lass das neue Board noch ausgesteckt.");
    try {
      const detected = await discover();
      const selected = detected.find(port => port.address === selectedPort?.address);
      const registered = selected && matchDevice(selected, detected, devices);
      if (selected && registered) {
        recognize(registered, selected, detected);
        return;
      }
      const recent = detected.filter(port => newUsbPorts.includes(port.address));
      const alreadyPlugged = selected ?? preferredNewPort(recent);
      if (alreadyPlugged) {
        const existing = matchDevice(alreadyPlugged, detected, devices);
        if (existing) {
          recognize(existing, alreadyPlugged, detected);
          return;
        }
        setDraftPort(alreadyPlugged.address);
        setMessage("USB-Port ausgewählt. Klicke beim ESP32 auf «Basis-MAC lesen», um das Board zu erkennen.");
        return;
      }
      const existing = detected.map(port => port.address);
      setBaseline(existing);
      setWatch({ baseline: existing, board: device.board, uid: device.uid });
      setMessage("Jetzt das Board einstecken. Vor dem Auslesen der Basis-MAC bittet OpenMCI um Zustimmung zum Neustart.");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    if (!watch) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastCandidate: string | undefined;
    const deadline = Date.now() + 30_000;
    async function detect() {
      timer = undefined;
      if (!watch || cancelled) return;
      if (Date.now() >= deadline) {
        setWatch(undefined);
        setMessage("Kein neuer Port erkannt. Suche erneut oder wähle den Port von Hand.");
        return;
      }
      try {
        const detected = await actions.current.discover();
        const added = detected.filter(port => !watch.baseline.includes(port.address));
        if (cancelled) return;
        if (!added.length || (added.length === 1 && lastCandidate !== added[0].address)) {
          lastCandidate = added[0]?.address;
          timer = setTimeout(detect, 1200);
          return;
        }
        setCandidates(added.map(port => port.address));
        if (added.length > 1) {
          const preferred = preferredNewPort(added);
          if (preferred) setDraftPort(current => current || preferred.address);
          setMessage(preferred
            ? suggestion(preferred)
            : "Mehrere neue Ports gefunden. Wähle den ESP32-Port und klicke auf «Basis-MAC lesen».");
        } else {
          const existing = matchDevice(added[0], detected, actions.current.devices);
          if (existing) {
            actions.current.recognize(existing, added[0], detected);
            return;
          }
          setDraftPort(added[0].address);
          if (boards.find(entry => entry.id === watch.board)?.fqbn.startsWith("esp32:esp32:")) {
            setScanning(true);
            setMessage("Neuer Port erkannt. Bestätige den Neustart, wenn OpenMCI die Basis-MAC lesen soll.");
            const identity = await actions.current.probe(added[0], watch.board, watch.baseline);
            if (!cancelled && identity) {
              if (actions.current.recognizeMac(identity, added[0], detected, watch.uid)) return;
              setDraft(current => current?.uid === watch.uid ? { ...current, baseMac: identity.mac, chip: identity.chip ?? undefined } : current);
              setMessage("ESP32-Daten gelesen. Prüfe das Boardmodell und ergänze Name und Geräte-ID.");
            } else if (!cancelled) {
              setMessage("USB-Port erkannt. Ergänze die Gerätedaten oder lies die Basis-MAC später aus.");
            }
          } else {
            setMessage("Neuer Port erkannt. Prüfe das Boardmodell und ergänze Name und Geräte-ID.");
          }
        }
      } catch (error) {
        if (!cancelled) setMessage(`Automatische Erfassung beendet. ${String(error)}`);
      } finally {
        if (!cancelled && !timer) {
          setScanning(false);
          setWatch(undefined);
        }
      }
    }
    // Give Windows time to enumerate both interfaces of boards with a USB hub.
    timer = setTimeout(detect, 1200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [watch]);

  async function readMac() {
    if (!draft || !probePort) return;
    setScanning(true);
    try {
      const existing = matchDevice(probePort, ports, devices);
      if (existing && existing.uid !== draft.uid) {
        recognize(existing, probePort, ports);
        return;
      }
      const identity = await probe(probePort, draft.board);
      if (identity) {
        if (recognizeMac(identity, probePort, ports, draft.uid)) return;
        setDraft(current => current?.uid === draft.uid ? { ...current, baseMac: identity.mac, chip: identity.chip ?? undefined } : current);
        setMessage("Basis-MAC gelesen. Die WLAN-STA- und AP-Adressen bleiben separate Felder.");
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  async function scan() {
    setScanning(true);
    try {
      const found = await discover();
      if (!baseline) {
        setBaseline(found.map(port => port.address));
        setMessage("Stecke das Board ein und klicke dann auf «Neuen Port suchen».");
      } else {
        const added = found.filter(port => !baseline.includes(port.address));
        setCandidates(added.map(port => port.address));
        const preferred = preferredNewPort(added);
        if (preferred) setDraftPort(current => found.some(port => port.address === current) ? current : preferred.address);
        setMessage(added.length === 1 ? "Neuer Port gefunden. Prüfe Boardtyp und Port vor dem Speichern."
          : preferred ? suggestion(preferred)
          : added.length ? "Mehrere neue Ports gefunden. Wähle den passenden Anschluss."
          : "Kein neuer Port gefunden. Du kannst einen vorhandenen Port auswählen.");
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  function submit() {
    if (!draft) return;
    const device = { ...draft, id: draft.id.trim(), name: draft.name.trim(), short: draft.short?.trim().slice(0, 4) || undefined };
    const others = devices.filter(entry => entry.uid !== device.uid);
    const port = ports.find(entry => entry.address === draftPort);
    const registered = port && matchDevice(port, ports, others);
    if (port && registered) {
      try { recognize(registered, port, ports); }
      catch (error) { setMessage(String(error)); }
      return;
    }
    if (!device.name || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(device.id)) {
      setMessage("Gib einen Namen und eine ID aus Buchstaben, Zahlen, Bindestrichen oder Unterstrichen ein.");
      return;
    }
    if (others.some(entry => entry.id.toLowerCase() === device.id.toLowerCase())) {
      setMessage("Diese Geräte-ID ist bereits vergeben.");
      return;
    }
    for (const [key, label] of macFields) {
      const mac = normalizeMac(device[key]);
      const owners = mac ? devicesWithMac(mac, others) : [];
      // Same MAC on another port: it is the registered board, not a new one.
      if (port && owners.length === 1) {
        try { recognize(owners[0], port, ports); }
        catch (error) { setMessage(String(error)); }
        return;
      }
      if (mac === undefined || owners.length) {
        setMessage(`${label} ist ungültig oder gehört bereits zu einem anderen Gerät.`);
        return;
      }
      device[key] = mac;
    }
    let reusableUsb = false;
    if (port) {
      const identity = usbKey(port);
      if (identity && others.some(entry => deviceHasUsbKey(entry, identity))) {
        setMessage("Diese USB-Seriennummer ist bereits einem anderen Gerät zugeordnet.");
        return;
      }
      device.lastPort = port.address;
      // A port without a unique serial is useful for this session only.
      if (identity && ports.filter(entry => usbKey(entry) === identity).length === 1) {
        device.usbKey = identity;
        reusableUsb = true;
      }
    }
    try {
      save([...others, device].sort((a, b) => a.name.localeCompare(b.name, "de-CH")));
      if (port) assign(device, port);
      setDraft(undefined);
      setMessage(port && !reusableUsb ? "Gespeichert. Ohne eindeutige USB-Seriennummer gilt die Zuordnung bis zur nächsten Portsuche." : "Gerät gespeichert.");
    } catch (error) {
      setMessage(String(error));
    }
  }

  async function remove(device: Device) {
    if (!await ask(`Gerät «${device.name}» aus der Liste löschen?\n\nSketches, denen es zugeordnet ist, zeigen danach eine Warnung, bis du ihnen ein anderes Gerät zuordnest.`,
      { title: "Gerät löschen", kind: "warning", okLabel: "Löschen", cancelLabel: "Abbrechen" })) return;
    save(devices.filter(entry => entry.uid !== device.uid));
    if (draft?.uid === device.uid) setDraft(undefined);
    setWatch(undefined);
    setMessage(`«${device.name}» gelöscht.`);
  }
  const stored = draft && devices.find(entry => entry.uid === draft.uid);
  const pairs = portPairs(ports, port => deviceAt(port)?.uid);
  const partner = (port: SerialPort) => {
    const pair = pairs.find(entry => entry.monitor === port || entry.flash === port);
    return pair ? ` · gehört zu ${(pair.monitor === port ? pair.flash : pair.monitor).address}` : "";
  };
  const fresh = ports.filter(entry => newUsbPorts.includes(entry.address) && !matchDevice(entry, ports, devices));

  return <>
    <div className="pin-tools"><button className="primary" disabled={scanning || !!watch} onClick={() => void addDevice()}>Gerät hinzufügen</button>
      {!draft && fresh.length > 1 && <button disabled={scanning || !!watch} title="Wählt unter den neuen Ports den direkten Anschluss des ESP-Chips, nicht den USB-Wandler" onClick={identifyChip}>Echten Chip identifizieren</button>}</div>
    {!draft && fresh.map(entry =>
      <div className="board-row" key={entry.address}>
        <span>Neuer USB-Seriell-Port · {entry.address}{kindLabel[portKind(entry)]}{partner(entry)}</span>
        <div className="pin-tools">
          <button disabled={scanning || !!watch} onClick={() => register(entry)}>Registrieren</button>
          <button onClick={() => dismissUsbPort(entry.address)}>Ausblenden</button>
        </div>
      </div>)}
    {draft && <form className="device-form" onSubmit={event => { event.preventDefault(); submit(); }}>
      <label>Name<input required value={draft.name} maxLength={80} placeholder="Gateway ESP32" onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>Geräte-ID für das Etikett<input required value={draft.id} maxLength={40} placeholder="GW-01" onChange={event => setDraft({ ...draft, id: event.target.value })} /></label>
      <label>Kürzel für kleine Etiketten<input value={draft.short ?? ""} maxLength={4} placeholder="Optional, z. B. GW1" onChange={event => setDraft({ ...draft, short: event.target.value })} /></label>
      <label>Boardmodell<select disabled={!!watch || scanning} value={draft.board} onChange={event => setDraft({ ...draft, board: event.target.value })}>
        {boards.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      {draft.chip && <label>Erkannter Chip<input readOnly value={draft.chip} /></label>}
      {macFields.map(([key, label]) => <label key={key}>{label}
        <input value={draft[key]} maxLength={17} autoComplete="off" placeholder="Optional" onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
      </label>)}
      <label>USB-Port<select value={draftPort} onChange={event => setDraftPort(event.target.value)}>
        <option value="">Keinen Port zuordnen</option>
        {ports.map(port => <option key={port.address} value={port.address}>{port.address}{candidates.includes(port.address) ? " · neu" : ""}{kindLabel[portKind(port)]}{usbKey(port) ? " · mit USB-Seriennummer" : ""}</option>)}
      </select></label>
      <label>Notizen<input value={draft.notes} maxLength={300} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label>
      <div className="pin-tools">
        <button type="button" disabled={scanning || !!watch} onClick={() => void scan()}>{baseline ? "Neuen Port suchen" : "USB-Erfassung starten"}</button>
        {espDevice && <button type="button" disabled={scanning || !!watch || !probePort} onClick={() => void readMac()}>Basis-MAC lesen</button>}
        <button type="submit" disabled={scanning || !!watch}>Gerät speichern</button>
        <button type="button" disabled={scanning} onClick={() => { setWatch(undefined); setDraft(undefined); setMessage(""); }}>Abbrechen</button>
        {stored && <button type="button" className="danger" disabled={scanning} onClick={() => void remove(stored)}>Gerät löschen</button>}
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
    {devices.map(device => {
      const currentPort = attached.get(device.uid);
      return <div className="board-row" key={device.uid}>
      <div><strong>{device.name} · {device.id}{device.short && ` · ${device.short}`}</strong>
        <p>{boards.find(entry => entry.id === device.board)?.name ?? device.board}
        {device.stationMac && ` · WLAN-STA ${device.stationMac}`}{(currentPort || device.lastPort) &&
          ` · ${currentPort ? currentPort.address : `zuletzt ${device.lastPort}`}`}</p></div>
      <div className="pin-tools">
        {currentPort && <span className="device-connected" title={`USB-Gerät an ${currentPort.address} erkannt`}>
          <span aria-hidden="true" /> Verbunden
        </span>}
        <button disabled={scanning} onClick={() => start(device)}>Bearbeiten</button>
        <button disabled={scanning} onClick={() => label(device)}>Etikett</button>
        <button disabled={!selectedPort || scanning} onClick={() => {
          if (selectedPort) {
            try {
              assign(device, selectedPort);
              setMessage(`${selectedPort.address} ist bis zur nächsten Portsuche als «${device.name}» zugeordnet.`);
            } catch (error) {
              setMessage(String(error));
            }
          }
        }}>Für gewählten Port</button>
        <button className="icon-btn" disabled={scanning} title="Gerät löschen" aria-label={`Gerät ${device.name} löschen`} onClick={() => void remove(device)}><Icon name="trash" size={16} /></button>
      </div>
    </div>;
    })}
  </>;
}
