// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { useAddon } from "./addons";
import { CodeHelp } from "./lsp";

/** What src-tauri/src/codehelp.rs passes on; without text clangd has ended. */
type CodeHelpEvent = { session: number; text: string | null };
/** "off" and "missing" mean that nothing runs; "failed" explains itself in the message. */
export type CodeHelpState = "none" | "off" | "missing" | "preparing" | "ready" | "failed";

const enabledKey = "core-studio.code-help.v1";
// The preparation asks Arduino CLI, so it waits until the window has settled.
const startDelay = 1200;

/** Headers a program includes. Other ones need another preparation. */
const includesOf = (source: string) => [...source.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)/gm)].map(match => match[1]).sort().join("|");

/** Suggestions, explanations and errors for the program that is open. */
export function useCodeHelp({ path, board, saved, ready }: {
  /** Main file of the program; missing while none is open. */
  path: string | undefined;
  /** Missing for ESP-IDF, empty while none is chosen. */
  board: string | undefined;
  /** Text of the main file as it is on disk. */
  saved: string;
  /** Everything needed for a build is there. */
  ready: boolean;
}) {
  const addon = useAddon("clangd");
  const [enabled, setEnabled] = useState(() => localStorage.getItem(enabledKey) !== "off");
  const [help, setHelp] = useState<CodeHelp>();
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const target = `${path ?? ""}|${board ?? "idf"}`;
  const helped = useRef("");
  const includes = includesOf(saved);
  const wanted = enabled && addon.checked && addon.ready && ready && !!path && board !== "";

  useEffect(() => {
    if (!wanted) {
      setHelp(undefined);
      void invoke("stop_code_help").catch(() => undefined);
      return;
    }
    // With another include the old help stays until the new one is ready.
    if (helped.current !== target) setHelp(undefined);
    let stopped = false, stopListening: (() => void) | undefined;
    const waiting = setTimeout(async () => {
      setPreparing(true);
      setError("");
      try {
        let session = 0;
        const next = new CodeHelp(message => void invoke("send_code_help", { session, message }).catch(() => undefined));
        const listening = await listen<CodeHelpEvent>("code-help", ({ payload }) => {
          if (payload.session !== session) return;
          if (payload.text !== null) return next.client.receive(payload.text);
          next.client.close();
          if (!stopped) {
            setHelp(undefined);
            setError("Die Schreibhilfe hat sich beendet.");
          }
        });
        stopListening = listening;
        if (stopped) return listening();
        session = await invoke<number>("start_code_help", { path, board: board ?? null });
        await next.start();
        if (stopped) return;
        helped.current = target;
        setHelp(next);
      } catch (reason) {
        if (!stopped) {
          setHelp(undefined);
          setError(String(reason instanceof Error ? reason.message : reason));
        }
      } finally {
        if (!stopped) setPreparing(false);
      }
    }, startDelay);
    return () => {
      stopped = true;
      clearTimeout(waiting);
      stopListening?.();
      setPreparing(false);
    };
  }, [wanted, target, includes, attempt]);

  const state: CodeHelpState = !path ? "none" : !enabled ? "off" : !addon.checked ? "none" : !addon.ready ? "missing"
    : preparing ? "preparing" : help ? "ready" : error ? "failed" : "none";
  return { addon, help, state, error, enabled,
    enable(on: boolean) {
      localStorage.setItem(enabledKey, on ? "on" : "off");
      setEnabled(on);
    },
    /** After a build or with a new library something may be known that was missing. */
    retry() {
      if (wanted && (!help || help.missesFile)) setAttempt(value => value + 1);
    } };
}

export type CodeHelpSetup = ReturnType<typeof useCodeHelp>;
