// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import * as dialog from "@tauri-apps/plugin-dialog";
import { spoken } from "./translate";

/** The windows of the system in the chosen language. */
const titled = <T extends { title?: string }>(options: T | undefined): T | undefined => options && { ...options, title: options.title && spoken(options.title) };

/** A question for the user with two answers. */
export type Question = { id: number; message: string; title: string; warning: boolean; ok: string; cancel: string; answer(yes: boolean): void };
let show: ((question: Question) => void) | undefined;
let last = 0;

/** The page shows the questions itself (ui/ConfirmHost.tsx), so they look like the rest of OpenMCI. */
export function showQuestions(handler: (question: Question) => void) {
  show = handler;
  return () => { if (show === handler) show = undefined; };
}

export function ask(message: string, options?: string | dialog.ConfirmDialogOptions): Promise<boolean> {
  const given = typeof options === "string" ? { title: options } : options ?? {};
  // Before the page is there, the window of the system asks.
  if (!show) return dialog.ask(spoken(message), { ...given, title: given.title && spoken(given.title), okLabel: given.okLabel && spoken(given.okLabel), cancelLabel: given.cancelLabel && spoken(given.cancelLabel) });
  return new Promise(resolve => show!({ id: ++last, message, title: given.title ?? "OpenMCI", warning: given.kind === "warning", ok: given.okLabel ?? "Ja", cancel: given.cancelLabel ?? "Nein", answer: resolve }));
}
export const save = (options?: dialog.SaveDialogOptions) => dialog.save(titled(options));
export const open = ((options?: dialog.OpenDialogOptions) => dialog.open(titled(options))) as typeof dialog.open;
