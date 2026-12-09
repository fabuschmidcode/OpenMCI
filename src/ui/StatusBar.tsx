// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import { Icon } from "./icons";

export type EspState = "ok" | "switch" | "wrong" | "missing" | "none";
const espText: Record<EspState, string> = {
  ok: "erkannt", wrong: "falscher ESP am Port", missing: "nicht angeschlossen", switch: "an anderem Port", none: "",
};

/** Bottom line: board, port and assigned ESP on the left, the last message on the right. */
export function StatusBar({ board, port, device, espState, connected, status, busy, problems, help, openBoards, openConnection, openProblems }: {
  board: string; port?: string; device?: string; espState: EspState; connected: boolean;
  status: string; busy: boolean; problems: number;
  /** State of the code help, and what a click on it does. */
  help?: { text: string; title: string; click(): void };
  openBoards: () => void; openConnection: () => void; openProblems: () => void;
}) {
  const failed = /fehlgeschlagen/i.test(status);
  return <footer className="status-bar" data-state={busy ? "busy" : failed ? "error" : "idle"}>
    <button className="status-item" onClick={openBoards} title={t("Board wählen")}><Icon name="boards" size={14} />{t(board)}</button>
    <button className="status-item" onClick={openConnection} title={t("USB-Port wählen")}>
      <Icon name="plug" size={14} />{port ?? t("Kein Port")}{connected && <span className="status-live">· {t("verbunden")}</span>}
    </button>
    {device && <button className="status-item" data-esp={espState} onClick={openConnection} title={t("Zugeordneter ESP")}>
      <span className="status-dot" aria-hidden="true" />{device}{espText[espState] && ` · ${t(espText[espState])}`}
    </button>}
    {problems > 0 && <button className="status-item status-problems" onClick={openProblems} title={t("Probleme anzeigen")}>
      <Icon name="alert" size={14} />{problems}
    </button>}
    {help && <button className="status-item status-live" onClick={help.click} title={help.title}><Icon name="code" size={14} />{help.text}</button>}
    <span className="status-message" role="status">{busy && <span className="spinner" aria-hidden="true" />}{status}</span>
  </footer>;
}
