// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { runClaudeTool, type ClaudeApp } from "./claude-tools";

const key = "core-studio.claude";
type Request = { id: number; tool: string; arguments: Record<string, unknown> | null };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Access of Claude Code to this window; off until the user switches it on. */
export function useClaude(app: ClaudeApp, busy: () => boolean, say: (text: string) => void) {
  const [on, setOn] = useState(() => localStorage.getItem(key) === "on");
  const [program, setProgram] = useState("");
  const [error, setError] = useState("");
  const now = useRef({ app, busy, say, on });
  now.current = { app, busy, say, on };
  const seen = useRef(new Map<string, string>());

  async function answer(request: Request) {
    // An operation of the user goes first. Afterwards React gets time to show its result.
    for (let round = 0; now.current.busy(); round++) {
      if (round >= 600) throw new Error("OpenMCI ist beschäftigt. Versuche es später noch einmal.");
      await pause(100);
    }
    await pause(50);
    if (!now.current.on) throw new Error("Der Benutzer hat den Zugriff ausgeschaltet.");
    now.current.say(`Claude Code: ${request.tool}`);
    return runClaudeTool(request.tool, request.arguments ?? {}, now.current.app, seen.current);
  }

  useEffect(() => {
    let queue = Promise.resolve();
    const listening = listen<Request>("claude-call", ({ payload }) => {
      // One after the other, each with the window as the one before left it.
      queue = queue.then(async () => {
        let ok = true;
        const text = await answer(payload).catch(reason => {
          ok = false;
          return reason instanceof Error ? reason.message : String(reason);
        });
        await pause(100);
        await invoke("claude_reply", { id: payload.id, ok, text }).catch(() => undefined);
      });
    });
    return () => { void listening.then(stop => stop(), () => undefined); };
  }, []);

  useEffect(() => {
    localStorage.setItem(key, on ? "on" : "off");
    setError("");
    void invoke<string>("claude_access", { on }).then(setProgram, reason => setError(String(reason)));
  }, [on]);

  return { on, setOn, error, program };
}

export type ClaudeAccess = ReturnType<typeof useClaude>;
