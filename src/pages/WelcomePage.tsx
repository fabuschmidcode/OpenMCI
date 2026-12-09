// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import { leafName, parentFolder, showPath } from "../library";
import type { ProjectGroup } from "../project";
import { Icon } from "../ui/icons";

type Props = {
  busy: boolean; groups: ProjectGroup[]; toolsMissing: boolean;
  newProject(): void; openProject(name: string): void; openPrograms(): void; openFile(): void; createIdf(): void; openSetup(): void;
};

/** Start page while no sketch is open: the user's projects first. */
export function WelcomePage({ busy, groups, toolsMissing, newProject, openProject, openPrograms, openFile, createIdf, openSetup }: Props) {
  return <div className="welcome">
    <div className="welcome-card">
      <span className="brand-mark brand-mark-large" aria-hidden="true"><Icon name="pins" size={30} /></span>
      <h2>{t("Willkommen bei OpenMCI")}</h2>
      <p className="slogan" lang="en">The microcontroller IDE, rethought.</p>
      {toolsMissing && <div className="callout warn welcome-setup" role="status"><Icon name="alert" size={16} />
        <div>Zum Kompilieren fehlen noch Werkzeuge. Die Einrichtung läuft einmal und braucht Internet.
          <div><button className="include-link" disabled={busy} onClick={() => openSetup()}>{t("Werkzeuge einrichten")}</button></div></div>
      </div>}
      <p className="muted">{groups.length ? t("Mach bei einem Projekt weiter oder lege ein neues an.") : t("Lege dein erstes Projekt an. OpenMCI kümmert sich um die Ablage.")}</p>
      {groups.length > 0 && <div className="welcome-projects">
        {groups.slice(0, 6).map(group => <button key={group.name} className="project-card" disabled={busy} onClick={() => openProject(group.name)}>
          <strong>{leafName(group.name)}</strong>
          <span className="muted">{parentFolder(group.name) && `${showPath(parentFolder(group.name))} · `}{group.targets.map(target => target.name).join(" · ") || t("Noch kein Sketch")}</span>
        </button>)}
      </div>}
      <div className="button-row">
        <button className="primary" disabled={busy} onClick={() => newProject()}><Icon name="newFile" size={16} />{t("Neues Projekt")}</button>
        <button disabled={busy} onClick={() => openPrograms()}><Icon name="programs" size={16} />{t("Alle Projekte")}</button>
      </div>
      <p className="welcome-more">
        <button className="include-link" disabled={busy} onClick={() => openFile()}>{t("Datei von diesem PC öffnen")}</button>
        <span aria-hidden="true">·</span>
        <button className="include-link" disabled={busy} onClick={() => createIdf()}>{t("Neues ESP-IDF-Projekt")}</button>
        <span aria-hidden="true">·</span>
        <button className="include-link" disabled={busy} onClick={() => openSetup()}>{t("Werkzeuge")}</button>
      </p>
      <ul className="shortcut-list">
        <li><kbd>Ctrl</kbd>+<kbd>R</kbd> {t("Kompilieren")}</li>
        <li><kbd>Ctrl</kbd>+<kbd>U</kbd> {t("Hochladen")}</li>
        <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> {t("Serieller Monitor")}</li>
      </ul>
    </div>
  </div>;
}
