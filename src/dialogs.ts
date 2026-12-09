// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import * as dialog from "@tauri-apps/plugin-dialog";
import { spoken } from "./translate";

/** The windows of the system in the chosen language. */
const titled = <T extends { title?: string }>(options: T | undefined): T | undefined => options && { ...options, title: options.title && spoken(options.title) };

export const ask = (message: string, options?: string | dialog.ConfirmDialogOptions) => dialog.ask(spoken(message), typeof options === "string" ? spoken(options) : options && {
  ...titled(options)!, okLabel: options.okLabel && spoken(options.okLabel), cancelLabel: options.cancelLabel && spoken(options.cancelLabel),
});
export const save = (options?: dialog.SaveDialogOptions) => dialog.save(titled(options));
export const open = ((options?: dialog.OpenDialogOptions) => dialog.open(titled(options))) as typeof dialog.open;
