// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import { withKeys } from "../shortcuts";
import { Icon, type IconName } from "./icons";

/** "setup" has no icon; the start page and the boards page lead there. */
export type View = "editor" | "pins" | "config" | "live" | "programs" | "libraries" | "boards" | "builds" | "git" | "devices" | "extensions" | "settings" | "setup";

const groups: { id: View; label: string; icon: IconName }[][] = [
  [
    { id: "editor", label: "Code-Editor", icon: "code" },
    { id: "pins", label: "Pin-Designer", icon: "pins" },
    { id: "config", label: "Konfiguration", icon: "sliders" },
    { id: "live", label: "Live-Pins", icon: "live" },
  ],
  [
    { id: "programs", label: "Projekte", icon: "programs" },
    { id: "libraries", label: "Bibliotheken", icon: "libraries" },
    { id: "boards", label: "Boards", icon: "boards" },
    { id: "builds", label: "Builds", icon: "archive" },
    { id: "git", label: "Git", icon: "branch" },
    { id: "devices", label: "Meine Geräte", icon: "devices" },
  ],
];

/** Narrow icon bar on the left, like VS Code. `badges` marks views with something to look at. */
export function ActivityBar({ view, change, badges, sidebarOpen, toggleSidebar, disabled }: {
  view: View; change: (view: View) => void; badges: Partial<Record<View, boolean>>;
  sidebarOpen: boolean; toggleSidebar: () => void; disabled: boolean;
}) {
  return <nav className="activity-bar" aria-label={t("Bereiche")}>
    {groups.map((group, index) => <div className="activity-group" key={index}>
      {group.map(item => <button key={item.id} className="activity-item" aria-pressed={view === item.id} disabled={disabled}
        title={t(item.label)} aria-label={t(item.label)} onClick={() => change(item.id)}>
        <Icon name={item.icon} size={22} />
        {badges[item.id] && <span className="activity-badge" aria-hidden="true" />}
      </button>)}
    </div>)}
    <div className="activity-group activity-bottom">
      <button className="activity-item" aria-pressed={view === "extensions"} disabled={disabled} title={t("Erweiterungen")} aria-label={t("Erweiterungen")} onClick={() => change("extensions")}><Icon name="puzzle" size={22} /></button>
      <button className="activity-item" aria-pressed={view === "settings"} disabled={disabled} title={t("Einstellungen")} aria-label={t("Einstellungen")} onClick={() => change("settings")}><Icon name="gear" size={22} /></button>
      <button className="activity-item" aria-pressed={sidebarOpen} aria-controls="connection-panel"
        title={withKeys(t("Verbindung ein-/ausblenden"), "connection")} aria-label={t("Verbindung ein-/ausblenden")} onClick={toggleSidebar}>
        <Icon name="plug" size={22} />
      </button>
    </div>
  </nav>;
}
