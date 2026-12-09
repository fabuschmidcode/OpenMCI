// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Plans building or flashing all firmware targets of a project in one go.
// Pure logic, so it can be tested without React or Tauri.

export type FlashTarget = { name: string; path: string; board: string | null; device: string | null };

export type FlashRow = {
  target: FlashTarget;
  /** Port this target is flashed on, or "". */
  address: string;
  /** The port was found through the assigned ESP, not picked by hand. */
  auto: boolean;
  /** Why this target cannot run, or "". */
  blocker: string;
};

/**
 * @param chosen  ports picked by hand, by target path; a port that is gone no longer counts
 * @param ports   addresses of all current ports
 * @param uidAt   uid of the registered device recognized on a port, if any
 * @param upload  false for a build without flashing: ports are ignored
 */
export function planFlash(
  targets: FlashTarget[],
  chosen: Record<string, string>,
  ports: string[],
  uidAt: (address: string) => string | undefined,
  upload: boolean,
): FlashRow[] {
  const rows = targets.map(target => {
    const manual = ports.includes(chosen[target.path]) ? chosen[target.path] : "";
    const matches = target.device ? ports.filter(address => uidAt(address) === target.device) : [];
    const address = manual || (matches.length === 1 ? matches[0] : "");
    return { target, address, auto: !manual && !!address, blocker: "" };
  });
  return rows.map(row => {
    const { target, address } = row;
    const found = address ? uidAt(address) : undefined;
    const blocker = !target.board ? "Kein Board gewählt"
      : !upload ? ""
      : !address ? (target.device ? "Zugeordneter ESP ist nicht angeschlossen" : "Port wählen oder ESP zuordnen")
      : rows.filter(other => other.address === address).length > 1 ? "Port ist mehrfach gewählt"
      : target.device && found && found !== target.device ? "Am Port steckt ein anderer ESP"
      : "";
    return { ...row, blocker };
  });
}

/**
 * Port of a target right before its upload, after the ports were read again.
 * An assigned ESP is followed to its new port; otherwise the planned port must still exist.
 */
export function portBeforeUpload(
  row: FlashRow,
  ports: string[],
  uidAt: (address: string) => string | undefined,
): string {
  const wanted = row.target.device;
  if (wanted) {
    const matches = ports.filter(address => uidAt(address) === wanted);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return "";
    // Another registered ESP now sits on the planned port.
    if (uidAt(row.address)) return "";
  }
  return ports.includes(row.address) ? row.address : "";
}

/** Splits builds into lanes that run at the same time. Builds for one board share caches, so they stay in one lane. */
export function buildLanes(rows: FlashRow[], lanes: number): FlashRow[][] {
  const groups = Map.groupBy(rows, row => row.target.board ?? "");
  const result: FlashRow[][] = Array.from({ length: Math.max(1, Math.min(lanes, groups.size)) }, () => []);
  for (const group of [...groups.values()].sort((a, b) => b.length - a.length)) {
    result.reduce((shortest, lane) => lane.length < shortest.length ? lane : shortest).push(...group);
  }
  return result;
}
