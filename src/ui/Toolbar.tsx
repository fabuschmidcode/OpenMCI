// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import type { ReactNode } from "react";
import type { Theme } from "../theme";
import { withKeys } from "../shortcuts";
import { Icon } from "./icons";

type Action = { run: () => void; disabled: boolean; reason?: string };

/** Top bar: app name and sketch on the left, the two main actions in the middle, file actions on the right. */
export function Toolbar({ sketchName, dirty, device, compile, upload, simulate, create, open, save, building, theme, toggleTheme, about }: {
  sketchName?: string; dirty: boolean; device?: string;
  compile: Action; upload: Action; simulate: Action; create: Action; open: Action; save: Action;
  building?: ReactNode; theme: Theme; toggleTheme: () => void; about: () => void;
}) {
  return <header className="toolbar">
    <div className="toolbar-title">
      <span className="brand-mark" aria-hidden="true"><Icon name="pins" size={16} /></span>
      <h1>OpenMCI</h1>
      {sketchName && <>
        <span className="toolbar-sep" aria-hidden="true">/</span>
        <span className="toolbar-sketch" title={dirty ? t("Ungespeicherte Änderungen") : undefined}>
          {sketchName}{dirty && <span className="dirty-dot" aria-label={t("ungespeichert")} />}
        </span>
      </>}
      {device && <span className="chip" title={t("Diesem Sketch zugeordneter ESP")}><Icon name="devices" size={13} />{device}</span>}
    </div>
    <div className="toolbar-main">
      <button className="btn-run" disabled={compile.disabled} title={withKeys(t(compile.reason ?? "Kompilieren"), "compile")} onClick={compile.run}>
        <Icon name="check" /> {t("Kompilieren")}
      </button>
      <button className="btn-upload" disabled={upload.disabled} title={withKeys(t(upload.reason ?? "Kompilieren und hochladen"), "upload")} onClick={upload.run}>
        <Icon name="upload" /> {t("Hochladen")}
      </button>
      <button className="btn-simulate" disabled={simulate.disabled} title={simulate.reason ? t(simulate.reason) : t("Ohne Board ausprobieren: läuft im Simulator auf diesem PC")} onClick={simulate.run}>
        <Icon name="play" /> {t("Simulator")}
      </button>
      {building}
    </div>
    <div className="toolbar-tools">
      <button className="icon-btn" disabled={create.disabled} title={t("Neuer Sketch oder neues Projekt")} aria-label={t("Neuer Sketch")} onClick={create.run}><Icon name="newFile" /></button>
      <button className="icon-btn" disabled={open.disabled} title={t("Projekte öffnen")} aria-label={t("Projekte öffnen")} onClick={open.run}><Icon name="open" /></button>
      <button className="icon-btn" disabled={save.disabled} title={withKeys(t("Speichern"), "save")} aria-label={t("Speichern")} onClick={save.run}><Icon name="save" /></button>
      <span className="toolbar-divider" aria-hidden="true" />
      <button className="icon-btn" onClick={toggleTheme} title={theme === "dark" ? t("Helles Design") : t("Dunkles Design")}
        aria-label={theme === "dark" ? t("Zu hellem Design wechseln") : t("Zu dunklem Design wechseln")}>
        <Icon name={theme === "dark" ? "sun" : "moon"} />
      </button>
      <button className="icon-btn" title={t("Über OpenMCI")} aria-label={t("Über OpenMCI")} onClick={about}><Icon name="info" /></button>
    </div>
  </header>;
}
