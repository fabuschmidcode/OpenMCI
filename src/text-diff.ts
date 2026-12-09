// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Line-based diff (longest common subsequence) for comparing sketch versions.

export type DiffLine = { kind: "same" | "add" | "del"; text: string; old?: number; new?: number };

/** Above this many line pairs the diff falls back to "all removed, all added" to stay fast. */
const limit = 4_000_000;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const head: DiffLine[] = a.slice(0, start).map((text, index) => ({ kind: "same", text, old: index + 1, new: index + 1 }));
  const tail: DiffLine[] = a.slice(endA).map((text, index) => ({ kind: "same", text, old: endA + index + 1, new: endB + index + 1 }));
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  const middle: DiffLine[] = [];
  if (midA.length * midB.length > limit) {
    midA.forEach((text, index) => middle.push({ kind: "del", text, old: start + index + 1 }));
    midB.forEach((text, index) => middle.push({ kind: "add", text, new: start + index + 1 }));
    return [...head, ...middle, ...tail];
  }
  // lengths[i][j] = LCS length of midA[i..] and midB[j..]
  const lengths = Array.from({ length: midA.length + 1 }, () => new Uint32Array(midB.length + 1));
  for (let i = midA.length - 1; i >= 0; i--) {
    for (let j = midB.length - 1; j >= 0; j--) {
      lengths[i][j] = midA[i] === midB[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < midA.length || j < midB.length) {
    if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
      middle.push({ kind: "same", text: midA[i], old: start + i + 1, new: start + j + 1 }); i++; j++;
    } else if (i < midA.length && (j === midB.length || lengths[i + 1][j] >= lengths[i][j + 1])) {
      // Prefer removals first, so a changed line reads "old, then new".
      middle.push({ kind: "del", text: midA[i], old: start + i + 1 }); i++;
    } else {
      middle.push({ kind: "add", text: midB[j], new: start + j + 1 }); j++;
    }
  }
  return [...head, ...middle, ...tail];
}

/** Counts added and removed lines. */
export function diffSummary(lines: DiffLine[]) {
  return { added: lines.filter(line => line.kind === "add").length, removed: lines.filter(line => line.kind === "del").length };
}
