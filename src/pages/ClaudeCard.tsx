// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import type { ClaudeAccess } from "../claude";

/** Lets the user give Claude Code access to this window. */
export function ClaudeCard({ claude }: { claude: ClaudeAccess }) {
  const [copied, setCopied] = useState(false);
  const command = `claude mcp add --scope user openmci -- "${claude.program}" --mcp`;
  return <section className="card">
    <div className="card-head"><h2 translate="no">Claude Code</h2></div>
    <p className="muted">Claude Code kann in diesem Fenster Sketches anlegen, ändern, kompilieren und simulieren. Hochladen auf ein Board musst du jedes Mal hier bestätigen. Was Claude liest, geht an Anthropic.</p>
    <label className="pin-tools"><input type="checkbox" checked={claude.on} onChange={event => claude.setOn(event.target.checked)} /> Zugriff für Claude Code erlauben</label>
    {claude.error && <p role="alert" className="callout danger">{claude.error}</p>}
    {claude.on && claude.program && <>
      <p className="muted">Einmal in einem Terminal ausführen, damit Claude Code OpenMCI kennt. Danach eine neue Claude-Sitzung starten.</p>
      <div className="pin-tools"><code translate="no">{command}</code>
        <button onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true), () => undefined)}>{copied ? "Kopiert" : "Kopieren"}</button></div>
    </>}
  </section>;
}
