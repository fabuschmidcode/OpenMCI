// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

/** Small line icons (24×24, stroke = currentColor), drawn here so the app needs no icon package. */
const paths = {
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16",
  pins: "M7 4h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM3 8h3M3 12h3M3 16h3M18 8h3M18 12h3M18 16h3M10 8h4v4h-4z",
  live: "M3 12h4l3-8 4 16 3-8h4",
  programs: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 13h8",
  libraries: "M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l3.8-1 3.7 15.5-3.8 1z",
  boards: "M4 5h16v14H4zM8 9h3v3H8zM14 9h2M14 12h2M8 15h8M2 9h2M2 13h2M20 9h2M20 13h2",
  devices: "M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3M6 6h12v12H6zM10 10h4v4h-4z",
  plug: "M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  upload: "M5 12h13M13 6l6 6-6 6",
  play: "M7 4l12 8-12 8z",
  popOut: "M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9",
  dock: "M4 5h16v14H4zM4 14h16",
  format: "M4 6h16M8 10h12M8 14h8M4 18h16",
  newFile: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M12 11v6M9 14h6",
  open: "M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 7v11a1 1 0 0 0 1 1h14l3-9H7l-3 9",
  save: "M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 3v5h7V3M8 21v-7h8v7",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
  redo: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3",
  refresh: "M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4",
  terminal: "M4 5h16v14H4zM7 10l3 2-3 2M12 15h5",
  chevronDown: "M6 9l6 6 6-6",
  chevronUp: "M6 15l6-6 6 6",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8v.01",
  alert: "M12 3l10 18H2zM12 10v5M12 18v.01",
  close: "M6 6l12 12M18 6L6 18",
  link: "M9 15l6-6M10 6.5l1.5-1.5a4 4 0 0 1 5.5 5.5L15.5 12M8.5 12L7 13.5a4 4 0 0 0 5.5 5.5l1.5-1.5",
  tag: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM8 8v.01",
  sidebar: "M4 5h16v14H4zM9 5v14",
  panel: "M4 5h16v14H4zM4 14h16",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  folderPlus: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5",
  move: "M3 12h12M11 7l5 5-5 5M20 5v14",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  copy: "M9 9h10v10H9zM5 15V5h10",
  compare: "M7 4v16M17 4v16M3 9l4-4 4 4M13 15l4 4 4-4",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9v.01",
  wifi: "M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5v.01",
  antenna: "M12 12v9M12 12a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM8.5 14.5a5 5 0 0 1 0-7M15.5 14.5a5 5 0 0 0 0-7M5.5 17.5a9.5 9.5 0 0 1 0-13M18.5 17.5a9.5 9.5 0 0 0 0-13",
  thermo: "M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v8",
  drop: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  archive: "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  branch: "M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v8M18 10c0 4-6 3-11 6",
  puzzle: "M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4z",
  sliders: "M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h9M17 18h3M15 16v4",
  gear: "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.9 2.9M16.2 16.2l2.9 2.9M4.9 19.1l2.9-2.9M16.2 7.8l2.9-2.9",
  robot: "M6 8h12v11H6zM12 4v4M9.5 12.5v1M14.5 12.5v1M9 16h6M3 12v4M21 12v4",
  display: "M3 5h18v11H3zM8 20h8M12 16v4",
  home: "M3 11l9-8 9 8M5 9.5V20h14V9.5M10 20v-6h4v6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
} as const;

export type IconName = keyof typeof paths;

/** Symbols a project can carry in the library. */
export const projectIcons: { name: IconName; label: string }[] = [
  { name: "boards", label: "Platine" }, { name: "devices", label: "Chip" }, { name: "code", label: "Code" },
  { name: "wifi", label: "WLAN" }, { name: "antenna", label: "Funk" }, { name: "thermo", label: "Temperatur" },
  { name: "drop", label: "Wasser" }, { name: "bulb", label: "Licht" }, { name: "sun", label: "Sonne" },
  { name: "bolt", label: "Strom" }, { name: "gear", label: "Motor" }, { name: "robot", label: "Roboter" },
  { name: "display", label: "Anzeige" }, { name: "live", label: "Messung" }, { name: "home", label: "Haus" },
  { name: "clock", label: "Uhr" }, { name: "plug", label: "Stecker" }, { name: "star", label: "Favorit" },
];
/** The symbol of a project, if the stored name is one of the known symbols. */
export const projectIcon = (name: string | null | undefined) => projectIcons.find(entry => entry.name === name)?.name;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return <svg className={className ? `icon ${className}` : "icon"} width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}
