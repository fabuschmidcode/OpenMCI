// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { language, languages, t, type Language } from "../i18n";
import { shortcutGroups } from "../shortcuts";
import type { ClaudeAccess } from "../claude";
import { ClaudeCard } from "./ClaudeCard";
import { readLayouts, removeLayout, setStartLayout, startLayout, storeLayout, type WindowLayout } from "../layouts";

/** Language and window layouts of OpenMCI itself. */
export function SettingsPage({ claude, changeLanguage, current, apply }: {
  claude: ClaudeAccess;
  changeLanguage(next: Language): void;
  /** The window as it looks now. */
  current: Omit<WindowLayout, "name">; apply(layout: WindowLayout): void;
}) {
  const [layouts, setLayouts] = useState(() => readLayouts(localStorage));
  const [start, setStart] = useState(() => startLayout(localStorage)?.name ?? "");
  const [name, setName] = useState("");
  return <div className="page">
    <header className="page-head"><h1>{t("Einstellungen")}</h1></header>
    <section className="card">
      <div className="card-head"><h2>{t("Sprache")}</h2></div>
      <div className="pin-tools"><select aria-label={t("Sprache")} value={language()} onChange={event => changeLanguage(event.target.value as Language)}>
        {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></div>
    </section>
    <section className="card">
      <div className="card-head"><h2>{t("Fenster-Layouts")}</h2></div>
      <p className="muted">Ein Layout merkt sich, ob das Verbindungsfeld und das untere Feld offen sind, wie hoch es ist und welcher Reiter vorne liegt.</p>
      <form className="pin-tools" onSubmit={event => { event.preventDefault(); if (!name.trim()) return; setLayouts(storeLayout(localStorage, { ...current, name: name.trim() })); setName(""); }}>
        <input aria-label="Name des Layouts" placeholder="z. B. Programmieren" maxLength={40} value={name} onChange={event => setName(event.target.value)} />
        <button disabled={!name.trim()}>Jetzigen Stand speichern</button>
      </form>
      {layouts.map(layout => <div className="board-row" key={layout.name}>
        <div><strong>{layout.name}</strong><p className="muted">{start === layout.name ? "Wird beim Start verwendet" : `Unteres Feld ${layout.panelOpen ? "offen" : "zu"}, Verbindung ${layout.sidebarOpen ? "offen" : "zu"}`}</p></div>
        <div className="pin-tools">
          <button onClick={() => apply(layout)}>Anwenden</button>
          <button className="ghost" onClick={() => { const next = start === layout.name ? "" : layout.name; setStartLayout(localStorage, next); setStart(next); }}>{start === layout.name ? "Nicht beim Start" : "Beim Start"}</button>
          <button className="ghost" onClick={() => { setLayouts(removeLayout(localStorage, layout.name)); if (start === layout.name) setStart(""); }}>Löschen</button>
        </div>
      </div>)}
    </section>
    <ClaudeCard claude={claude} />
    <section className="card">
      <div className="card-head"><h2>{t("Tastenkürzel")}</h2></div>
      <div className="shortcut-groups">{shortcutGroups().map(([title, entries]) => <section key={title}>
        <h3>{title}</h3>
        <dl className="shortcut-list">{entries.map(([keys, label]) => <div key={keys}><dt><kbd translate="no">{keys}</kbd></dt><dd>{label}</dd></div>)}</dl>
      </section>)}</div>
    </section>
  </div>;
}
