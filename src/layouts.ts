// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Named arrangements of the window: which panels are open and how high they are.

const panelTabs = ["output", "problems", "serial", "plotter", "search", "simulator"] as const;
export type WindowLayout = { name: string; sidebarOpen: boolean; panelOpen: boolean; panelTab: typeof panelTabs[number]; panelHeight: number };
type Store = Pick<Storage, "getItem" | "setItem">;

const key = "core-studio.window-layouts.v1";
const activeKey = "core-studio.window-layout";

export function readLayouts(store: Store): WindowLayout[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is WindowLayout => !!entry && typeof entry.name === "string" && !!entry.name
      && panelTabs.includes(entry.panelTab) && Number.isFinite(entry.panelHeight) && typeof entry.sidebarOpen === "boolean" && typeof entry.panelOpen === "boolean") : [];
  } catch {
    return [];
  }
}

/** Saves a layout; one of the same name is replaced. */
export function storeLayout(store: Store, layout: WindowLayout): WindowLayout[] {
  const next = [...readLayouts(store).filter(entry => entry.name !== layout.name), layout].sort((a, b) => a.name.localeCompare(b.name));
  store.setItem(key, JSON.stringify(next));
  return next;
}

export function removeLayout(store: Store, name: string): WindowLayout[] {
  const next = readLayouts(store).filter(entry => entry.name !== name);
  store.setItem(key, JSON.stringify(next));
  if (store.getItem(activeKey) === name) store.setItem(activeKey, "");
  return next;
}

/** The layout OpenMCI starts with. */
export const startLayout = (store: Store) => readLayouts(store).find(entry => entry.name === store.getItem(activeKey));
export const setStartLayout = (store: Store, name: string) => store.setItem(activeKey, name);
