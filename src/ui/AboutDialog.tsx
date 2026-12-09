// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

const project = "https://github.com/fabuschmidcode/OpenMCI";
/** The app opens these pages itself (`open_project_page` in main.rs), the window must not leave its own page. */
const links = [
  { page: "license", label: "Lizenztext", address: `${project}/blob/main/LICENSE` },
  { page: "source", label: "Quellcode", address: project },
];

/** Version, copyright and license of OpenMCI. */
export function AboutDialog({ close }: { close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [version, setVersion] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    getVersion().then(setVersion, reason => setError(String(reason)));
  }, []);

  return <dialog ref={dialog} className="dialog new-dialog about-dialog" aria-labelledby="about-title" onCancel={event => { event.preventDefault(); close(); }}>
    <form onSubmit={event => { event.preventDefault(); close(); }}>
      <h2 id="about-title">Über OpenMCI</h2>
      <div>
        <p><strong>OpenMCI – Open Microcontroller IDE</strong></p>
        <p className="muted">{`Version ${version || "…"}`}</p>
        <p className="muted">Copyright (C) 2026 Fabian Schmid</p>
      </div>
      <p>OpenMCI ist freie Software unter der GNU General Public License, Version 3.0 oder später. Du darfst es unter den Bedingungen dieser Lizenz weitergeben und verändern.</p>
      <p>OpenMCI wird ohne jegliche Gewährleistung geliefert.</p>
      <div>
        {links.map(link => <p key={link.page}><span className="muted">{link.label}</span>
          <button type="button" className="include-link" onClick={() => { setError(""); invoke("open_project_page", { page: link.page }).catch(reason => setError(String(reason))); }}>{link.address}</button></p>)}
      </div>
      {error && <p role="alert" className="callout danger">{error}</p>}
      <div className="dialog-actions"><button className="primary">Schliessen</button></div>
    </form>
  </dialog>;
}
