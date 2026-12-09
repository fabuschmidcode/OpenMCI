// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";

/** Helper programs that are downloaded on a click (src-tauri/src/addons.rs). */
export type AddonId = "simulator" | "clangd";
type AddonStatus = { id: AddonId; ready: boolean; bytes: number };

export function useAddon(id: AddonId) {
  // Until the answer is there, the addon counts as installed, so that nothing flashes up.
  const [status, setStatus] = useState<AddonStatus>({ id, ready: true, bytes: 0 });
  const [checked, setChecked] = useState(false);
  const [percent, setPercent] = useState<number>();
  const [error, setError] = useState("");
  async function refresh() {
    const found = (await invoke<AddonStatus[]>("addon_status") ?? []).find(entry => entry.id === id);
    if (found) setStatus(found);
    setChecked(true);
  }
  useEffect(() => { void refresh().catch(() => undefined); }, []);
  async function install() {
    if (percent !== undefined) return;
    setError("");
    setPercent(0);
    const stop = await listen<number>("addon", event => setPercent(event.payload)).catch(() => undefined);
    try {
      await invoke("install_addon", { id });
      await refresh();
    } catch (reason) {
      setError(String(reason));
    } finally {
      stop?.();
      setPercent(undefined);
    }
  }
  return { ready: status.ready, checked, megabytes: Math.ceil(status.bytes / 1_000_000), percent, error, install, refresh };
}

export type Addon = ReturnType<typeof useAddon>;
