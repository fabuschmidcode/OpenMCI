// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import type { Addon } from "../addons";
import type { CodeHelpSetup } from "../code-help";
import type { BuildResult } from "../project";
import { checks, defaultPackages, setupNeeded, type SetupPackage, type ToolStatus } from "../tool-setup";
import { Icon } from "../ui/icons";

type Props = {
  codeHelp: CodeHelpSetup;
  simulator: Addon;
  status: ToolStatus | undefined;
  busy: boolean;
  refresh(): Promise<void>;
  run(action: () => Promise<void>): void;
  setStatus(text: string): void;
};

function AddonRow({ addon, name, text }: { addon: Addon; name: string; text: string }) {
  return <div className="board-row">
    <div><strong>{name}</strong><p className="muted">{text}</p>
      {addon.error && <p role="alert" className="callout danger"><Icon name="alert" size={16} />{addon.error}</p>}</div>
    <div className="pin-tools">{addon.ready ? <span className="muted"><Icon name="check" size={14} /> Installiert</span>
      : <button disabled={addon.percent !== undefined} onClick={() => void addon.install()}>{addon.percent === undefined ? `Herunterladen (${addon.megabytes} MB)` : `Wird geladen … ${addon.percent} %`}</button>}</div>
  </div>;
}

/** «Werkzeuge einrichten»: what is installed, and a one-time download of the board packages. */
export default function SetupPage({ status, codeHelp, simulator, busy, refresh, run, setStatus }: Props) {
  const [packages, setPackages] = useState<SetupPackage[]>();
  const [lines, setLines] = useState<string[]>([]);
  const [result, setResult] = useState<BuildResult>();
  const logRef = useRef<HTMLPreElement>(null);
  const chosen = packages ?? (status ? defaultPackages(status) : []);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [lines]);

  function toggle(item: SetupPackage, on: boolean) {
    setPackages(on ? [...new Set([...chosen, item])] : chosen.filter(entry => entry !== item));
  }

  function install() {
    run(async () => {
      setLines([]);
      setResult(undefined);
      setStatus("Werkzeuge werden eingerichtet …");
      const stop = await listen<string>("tool-setup", event => setLines(current => [...current, event.payload])).catch(() => undefined);
      try {
        const outcome = await invoke<BuildResult>("install_tools", { packages: chosen });
        setResult(outcome);
        // Without live events (browser preview) the full log arrives with the result.
        setLines(current => current.length ? current : outcome.stdout.split("\n").filter(Boolean));
        setStatus(outcome.success ? "Werkzeuge eingerichtet" : "Einrichtung fehlgeschlagen");
      } finally {
        stop?.();
        await refresh();
      }
    });
  }

  return <div className="page">
    <header className="page-head">
      <h1>Werkzeuge einrichten</h1>
      <p>OpenMCI braucht zum Kompilieren das Arduino CLI und ein Boardpaket. Die Einrichtung läuft einmal und braucht Internet. Danach braucht OpenMCI das Internet nur noch für neue Pakete und Bibliotheken.</p>
    </header>
    <section className="card">
      <div className="card-head"><h2>Stand</h2>
        <button className="ghost" disabled={busy} onClick={() => run(refresh)}>Neu prüfen</button></div>
      {!status ? <p role="status">Werkzeuge werden geprüft …</p> :
        <ul className="setup-checks">
          {checks(status).map(item => <li key={item.label} data-ok={item.ok}>
            <Icon name={item.ok ? "check" : "alert"} size={16} />
            <strong>{item.label}</strong><span className="muted">{item.detail}</span>
          </li>)}
        </ul>}
      {status && !setupNeeded(status) && !result && <p className="muted">Alles Nötige ist vorhanden. Weitere Pakete kannst du unten ergänzen.</p>}
    </section>
    {status && !status.cli && <p role="alert" className="callout danger"><Icon name="alert" size={16} />
      Das Arduino CLI fehlt. Es gehört zum Installationsprogramm von OpenMCI. Installiere OpenMCI neu oder starte es mit «Start-OpenMCI.cmd».</p>}
    {status?.cli && <section className="card">
      <div className="card-head"><h2>Boardpakete herunterladen</h2></div>
      <label className="setup-choice"><input type="checkbox" checked={chosen.includes("esp32")} disabled={busy}
        onChange={event => toggle("esp32", event.target.checked)} />
        ESP32 (alle ESP32-Boards) · Version {status.recommendedEsp32} <span className="muted">· gross, mehrere hundert MB</span></label>
      <label className="setup-choice"><input type="checkbox" checked={chosen.includes("avr")} disabled={busy}
        onChange={event => toggle("avr", event.target.checked)} />
        Arduino AVR (Uno, Nano, Mega, Leonardo) <span className="muted">· klein</span></label>
      <p className="muted">Lädt von den offiziellen Quellen von Arduino und Espressif. Bereits installierte Pakete bleiben unverändert. Danach setzt OpenMCI die Korrektur für Pfade mit Leerzeichen.</p>
      <div className="pin-tools">
        <button className="primary" disabled={busy || !chosen.length} onClick={install}>
          <Icon name="check" size={16} />Einrichten</button>
      </div>
    </section>}
    <section className="card">
      <div className="card-head"><h2>Zusatzprogramme</h2></div>
      <p className="muted">Nicht nötig, aber praktisch. OpenMCI lädt sie erst auf deinen Klick, direkt von Espressif.</p>
      <AddonRow addon={codeHelp.addon} name="Schreibhilfe" text="Schlägt beim Schreiben passende Befehle vor, erklärt sie und unterstreicht Fehler schon vor dem Kompilieren." />
      {codeHelp.addon.ready && <label className="setup-choice"><input type="checkbox" checked={codeHelp.enabled} onChange={event => codeHelp.enable(event.target.checked)} />
        Schreibhilfe benutzen</label>}
      <AddonRow addon={simulator} name="Simulator" text="Lässt Programme für ESP32, ESP32-S3 und ESP32-C3 auf diesem PC laufen, ohne Board." />
    </section>
    {(lines.length > 0 || result) && <section className="card">
      <div className="card-head"><h2>{!result ? "Läuft …" : result.success ? "Fertig" : "Fehlgeschlagen"}</h2></div>
      {result && !result.success && <p role="alert" className="callout danger"><Icon name="alert" size={16} />{result.stderr}</p>}
      {result?.success && <p className="callout"><Icon name="check" size={16} />Du kannst jetzt kompilieren und hochladen.</p>}
      <pre className="setup-log" ref={logRef}>{lines.join("\n")}</pre>
    </section>}
  </div>;
}
