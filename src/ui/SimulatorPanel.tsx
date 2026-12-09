// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { Pins } from "../pins";
import type { Simulator } from "../simulator";
import { pinKinds, type SimulatorPin } from "../simulator-data";
import { Icon } from "./icons";

function PinRow({ pin, name, set }: { pin: SimulatorPin; name?: string; set(value: number): void }) {
  const kind = pinKinds[pin.kind];
  const on = pin.value > 0;
  return <li className="sim-pin" data-on={on}>
    <span className="sim-lamp" style={kind.max > 1 && !kind.input ? { opacity: .2 + .8 * Math.min(1, pin.value / kind.max) } : undefined} aria-hidden="true" />
    <span className="sim-name"><strong>GPIO {pin.pin}</strong>{name && ` ${name}`}<small>{t(kind.label)}</small></span>
    {!kind.input ? <span className="sim-value">{kind.max === 1 ? on ? "HIGH" : "LOW" : pin.value}</span>
      : kind.max === 1 ? <button aria-pressed={on} title={t("Umschalten")} onClick={() => set(on ? 0 : 1)}>{on ? "HIGH" : "LOW"}</button>
      : <label className="sim-slider"><input type="range" min={0} max={kind.max} value={pin.value} aria-label={`GPIO ${pin.pin}`} onChange={event => set(Number(event.target.value))} />{pin.value}</label>}
  </li>;
}

/** Output, input and pins of the program that runs in the simulator. */
export function SimulatorPanel({ simulator, pins, blocked, start }: {
  simulator: Simulator; pins: Pins;
  /** Why nothing can be started. */
  blocked?: string; start(): void;
}) {
  const { addon, running, lines, message } = simulator;
  const [input, setInput] = useState("");
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => { output.current?.scrollTo({ top: output.current.scrollHeight }); }, [lines]);
  if (!addon.ready) return <div className="sim-setup">
    <p>{t("Mit dem Simulator läuft dein Programm auf diesem PC, ganz ohne Board. Er stammt von Espressif und muss einmal heruntergeladen werden.")}</p>
    <button className="primary" disabled={addon.percent !== undefined} onClick={() => void addon.install()}>
      {addon.percent === undefined ? `${t("Simulator herunterladen")} (${addon.megabytes} MB)` : `${t("Wird geladen")} … ${addon.percent} %`}</button>
    {addon.error && <p role="alert" className="callout danger">{addon.error}</p>}
  </div>;
  const used = Object.values(simulator.pins).sort((a, b) => a.pin - b.pin);
  return <div className="simulator">
    <div className="sim-bar">
      {running ? <button onClick={simulator.stop}>{t("Stoppen")}</button>
        : <button className="primary" disabled={!!blocked} title={blocked && t(blocked)} onClick={start}><Icon name="play" size={14} /> {t("Starten")}</button>}
      <button className="ghost" disabled={lines.length < 2} onClick={simulator.clear}>{t("Leeren")}</button>
      <span className="panel-note">{message || (running ? t("Programm läuft im Simulator") : t("WLAN, Bluetooth und angeschlossene Bauteile gibt es im Simulator nicht."))}</span>
    </div>
    <div className="sim-body">
      <div className="sim-serial">
        <pre ref={output} className="log">{lines.join("\n")}</pre>
        {running && <form onSubmit={event => { event.preventDefault(); simulator.send(`${input}\n`); setInput(""); }}>
          <input aria-label={t("An das Programm senden")} placeholder={t("An das Programm senden")} value={input} onChange={event => setInput(event.target.value)} />
          <button>{t("Senden")}</button>
        </form>}
      </div>
      {used.length > 0 && <ul className="sim-pins" aria-label={t("Pins")}>
        {used.map(pin => <PinRow key={pin.pin} pin={pin} name={pins[pin.pin]?.name} set={value => simulator.setPin(pin.pin, value)} />)}
      </ul>}
    </div>
  </div>;
}
