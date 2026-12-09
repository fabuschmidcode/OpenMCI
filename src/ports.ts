// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { SerialPort } from "./devices";
import { reconcilePorts } from "./usb-discovery";

/** Serial ports, the selected one and the devices assigned by hand for this connection. */
export function usePorts() {
  const [ports, setPorts] = useState<SerialPort[]>([]);
  const [newUsbPorts, setNewUsbPorts] = useState<string[]>([]);
  const [portAddress, setPortAddress] = useState("");
  /** Port address to device uid, for devices without a unique USB identity. */
  const [assigned, setAssigned] = useState<Record<string, string>>({});

  /** Takes over a new port list. Selection and manual assignments survive only on unchanged ports. */
  function apply(detected: SerialPort[], announce: boolean) {
    const update = reconcilePorts(ports, detected);
    setPorts(detected);
    if (announce) {
      setNewUsbPorts(current => [...new Set([...current.filter(address => update.retained.has(address)), ...update.added])]);
    }
    setAssigned(current => Object.fromEntries(Object.entries(current).filter(([address]) => update.retained.has(address))));
    if (portAddress && !update.retained.has(portAddress)) setPortAddress("");
  }

  return {
    ports, setPorts, portAddress, setPortAddress, assigned, newUsbPorts, apply,
    /** Forgets selection and assignments and reads all ports again. */
    async discover() {
      setPorts([]);
      setPortAddress("");
      setAssigned({});
      const detected = await invoke<SerialPort[]>("list_ports");
      setPorts(detected);
      return detected;
    },
    /** Reads the ports again and keeps what still applies. */
    async rescan() {
      const detected = await invoke<SerialPort[]>("list_ports");
      apply(detected, false);
      return detected;
    },
    assign(address: string, uid: string) {
      setAssigned(current => ({ ...current, [address]: uid }));
      setPortAddress(address);
    },
    dismissNew(address: string) {
      setNewUsbPorts(current => current.filter(entry => entry !== address));
    },
  };
}

/**
 * Watches USB serial devices in the background. The cheap snapshot must be the same twice in a
 * row before the full port list is read, so a device that is still enumerating is not reported.
 * @param paused  no polling during an operation or an open serial connection
 * @param pending set while an operation runs; its result must not be overwritten
 */
export function usePortWatch(usbPorts: ReturnType<typeof usePorts>, paused: boolean, pending: RefObject<boolean>) {
  const known = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (paused) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let candidate: string | undefined;
    async function poll() {
      try {
        const snapshot = JSON.stringify(await invoke<string[]>("usb_port_snapshot"));
        if (cancelled || pending.current) return;
        if (known.current === undefined) known.current = snapshot;
        if (snapshot === known.current) {
          candidate = undefined;
          return;
        }
        if (candidate !== snapshot) {
          candidate = snapshot;
          return;
        }
        const detected = await invoke<SerialPort[]>("list_ports");
        if (cancelled || pending.current) return;
        known.current = snapshot;
        candidate = undefined;
        usbPorts.apply(detected, true);
      } catch {
        // Startup and manual scans still report errors through the existing path.
      } finally {
        if (!cancelled) timer = setTimeout(poll, 1500);
      }
    }
    timer = setTimeout(poll, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [paused, usbPorts.ports, usbPorts.portAddress]);
}
