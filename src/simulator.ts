// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { useAddon } from "./addons";
import { applyPins, appendText, type SimulatorPin } from "./simulator-data";

/** What src-tauri/src/simulator.rs reports while a program runs. */
type SimulatorEvent = { run: number; text: string; pins: string[]; ended: string | null };

/** Why a program cannot run in the simulator; `chip` for ESP-IDF, `fqbn` for Arduino. */
export function simulatorBlocker(chip: string, fqbn: string) {
  const known = chip ? ["esp32", "esp32s3", "esp32c3"].includes(chip) : !fqbn || fqbn.startsWith("esp32:");
  return known ? undefined : "Der Simulator kennt nur ESP32, ESP32-S3 und ESP32-C3";
}

/** The program that runs in the simulator on this PC. */
export function useSimulator() {
  const addon = useAddon("simulator");
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([""]);
  const [pins, setPins] = useState<Record<number, SimulatorPin>>({});
  const [message, setMessage] = useState("");
  /** Number of the run that is shown, and the last one that was stopped: what still comes from it is ignored. */
  const run = useRef(0);
  const stopped = useRef(0);

  function reset() {
    setLines([""]);
    setPins({});
    setMessage("");
  }

  useEffect(() => {
    const listening = listen<SimulatorEvent>("simulator", ({ payload }) => {
      if (payload.run < run.current || payload.run <= stopped.current) return;
      if (payload.run > run.current) {
        run.current = payload.run;
        reset();
        setRunning(true);
      }
      if (payload.text) setLines(current => appendText(current, payload.text));
      if (payload.pins.length) setPins(current => applyPins(current, payload.pins));
      if (payload.ended !== null) {
        setRunning(false);
        setMessage(payload.ended || "Der Simulator hat sich beendet.");
      }
    });
    return () => { void listening.then(stop => stop(), () => undefined); };
  }, []);

  async function stop() {
    stopped.current = run.current;
    await invoke("stop_simulator");
    setRunning(false);
  }

  const failed = (reason: unknown) => setMessage(String(reason));
  return { addon, running, lines, pins, message, reset, clear: () => setLines([""]),
    stop: () => void stop().catch(failed),
    send: (text: string) => void invoke("write_simulator", { text }).catch(failed),
    setPin: (pin: number, value: number) => {
      setPins(current => ({ ...current, [pin]: { ...current[pin], value } }));
      void invoke("set_simulator_pin", { pin, value }).catch(failed);
    } };
}

export type Simulator = ReturnType<typeof useSimulator>;
