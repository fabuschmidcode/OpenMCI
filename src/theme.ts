// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useState } from "react";

export type Theme = "dark" | "light";
const themeKey = "core-studio.theme.v1";

/** Saved choice; on the first start the Windows setting decides, dark if unknown. */
export function initialTheme(saved: string | null, prefersLight: boolean): Theme {
  if (saved === "dark" || saved === "light") return saved;
  return prefersLight ? "light" : "dark";
}

function readTheme(): Theme {
  let saved: string | null = null;
  try { saved = localStorage.getItem(themeKey); } catch { /* storage blocked */ }
  return initialTheme(saved, window.matchMedia?.("(prefers-color-scheme: light)").matches ?? false);
}

/** Sets `data-theme` on <html> and remembers the choice. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch { /* storage blocked */ }
  }, [theme]);
  return { theme, toggle: () => setTheme(current => current === "dark" ? "light" : "dark") };
}
