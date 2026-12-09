// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { includedHeaders } from "./include-directives";

export type LibraryOption = { name: string; description: string; versions: string[] };
export type IncludeFinding = {
  header: string;
  status: "available" | "choice" | "missing";
  detail: string;
  location: string | null;
  candidates: LibraryOption[];
};

export function useIncludeInstaller(path: string | undefined, session: number, board: string, source: string, busy: boolean) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem("core-studio.auto-libraries") !== "off");
  const [running, setRunning] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<{ key: string; findings?: IncludeFinding[]; error?: string }>();
  const active = useRef(false);
  const record = useRef({ session: -1, baseline: new Set<string>(), attempted: new Set<string>() });
  const headers = useMemo(() => includedHeaders(source), [source]);
  const headerKey = JSON.stringify(headers);
  const key = `${session}/${board}/${headerKey}`;
  const currentKey = useRef(key);
  currentKey.current = key;

  useEffect(() => {
    const currentHeaders: string[] = JSON.parse(headerKey);
    if (record.current.session !== session) {
      record.current = { session, baseline: new Set(currentHeaders), attempted: new Set() };
      setReport(undefined);
    }
    if (!path || !board || busy || !currentHeaders.length) return;
    const timer = setTimeout(() => {
      if (active.current) return;
      const current = record.current;
      const autoHeaders = enabled ? currentHeaders.filter(header =>
        !current.baseline.has(header) && !current.attempted.has(`${board}/${header}`)) : [];
      autoHeaders.forEach(header => current.attempted.add(`${board}/${header}`));
      if (autoHeaders.length) {
        active.current = true;
        setRunning(true);
      }
      void invoke<IncludeFinding[]>("resolve_sketch_includes", { path, board, headers: currentHeaders, autoHeaders }).then(findings => {
        if (currentKey.current === key) setReport({ key, findings });
      }).catch(error => {
        if (currentKey.current === key) setReport({ key, error: String(error) });
      }).finally(() => {
        if (autoHeaders.length) {
          active.current = false;
          setRunning(false);
          if (currentKey.current !== key) setRefresh(value => value + 1);
        }
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [path, session, board, headerKey, key, busy, enabled, refresh]);

  function toggle(value: boolean) {
    setEnabled(value);
    localStorage.setItem("core-studio.auto-libraries", value ? "on" : "off");
    if (value) record.current.attempted.clear();
  }

  const current = report?.key === key ? report : undefined;
  return { enabled, toggle, running, headers, findings: current?.findings, error: current?.error, active };
}
