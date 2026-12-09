// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { kilobytes, percent, type Memory } from "../memory";

export function MemoryBar({ label, memory }: { label: string; memory?: Memory }) {
  if (!memory) return null;
  const share = percent(memory);
  return <div className="memory-bar" data-tone={share >= 95 ? "danger" : share >= 80 ? "warn" : "ok"}>
    <span>{label}</span><div role="meter" aria-label={label} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, share)}%` }} /></div>
    <span>{kilobytes(memory.used)} von {kilobytes(memory.total)} ({share} %)</span>
  </div>;
}
