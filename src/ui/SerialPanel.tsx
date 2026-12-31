// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { memo, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { baudRates, clock, lineEndNames, lineEnds, readPrefs, remember, type LineEnd, type SerialPrefs } from "../serial-text";
import type { UsbMonitor } from "../usb-monitor";

const prefsKey = "core-studio.serial-monitor.v1";
// Outlives a change to another tab, but not the program.
let sent: string[] = [];

const Line = memo(({ at, text, times }: { at: number; text: string; times: boolean }) =>
  <div>{times && <span className="serial-time">{clock(at)} → </span>}{text || (times ? "" : "\u00a0")}</div>);

/** Serial monitor: received lines, and a field to send commands to the board. */
export function SerialPanel({ usb, hint }: { usb: UsbMonitor; hint?: string }) {
  const [prefs, setPrefs] = useState(() => readPrefs(localStorage.getItem(prefsKey)));
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  /** Position in the sent texts while leafing through them with the arrow keys. */
  const [back, setBack] = useState(0);
  const output = useRef<HTMLDivElement>(null);
  const last = usb.lines.at(-1)?.id;
  useEffect(() => {
    if (prefs.follow && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [prefs.follow, prefs.times, last, usb.partial]);

  function change(next: Partial<SerialPrefs>) {
    const all = { ...prefs, ...next };
    setPrefs(all);
    localStorage.setItem(prefsKey, JSON.stringify(all));
  }
  async function send() {
    const whole = text + lineEnds[prefs.end];
    if (!whole || sending) return;
    setSending(true);
    try {
      await usb.send(whole);
      sent = remember(sent, text);
      setBack(0);
      setText("");
      setError("");
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason));
    } finally {
      setSending(false);
    }
  }
  function leaf(step: number) {
    const next = Math.min(sent.length, Math.max(0, back + step));
    setBack(next);
    setText(next ? sent[sent.length - next] : "");
  }

  return <div className="serial-monitor">
    <form className="serial-send" onSubmit={event => { event.preventDefault(); void send(); }}>
      <input aria-label={t("Befehl an das Board senden")} placeholder={usb.connected ? t("Befehl eingeben und mit Enter senden") : t("Zum Senden zuerst verbinden")}
        disabled={!usb.connected} value={text} spellCheck={false} autoComplete="off" onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          leaf(event.key === "ArrowUp" ? 1 : -1);
        }} />
      <select aria-label={t("Zeilenende")} title={t("Was nach dem Befehl mitgeschickt wird")} value={prefs.end} onChange={event => change({ end: event.target.value as LineEnd })}>
        {Object.entries(lineEndNames).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
      </select>
      <button className="primary" disabled={!usb.connected || sending}>{t("Senden")}</button>
      <label title={t("Springt bei neuen Zeilen ans Ende. Hochscrollen schaltet es aus.")}><input type="checkbox" checked={prefs.follow} onChange={event => change({ follow: event.target.checked })} /> {t("Automatisch scrollen")}</label>
      <label title={t("Zeigt vor jeder Zeile, wann sie am PC angekommen ist")}><input type="checkbox" checked={prefs.times} onChange={event => change({ times: event.target.checked })} /> {t("Uhrzeit")}</label>
      <select aria-label={t("Baudrate")} value={usb.baud} disabled={usb.active} onChange={event => usb.setBaud(Number(event.target.value))}>
        {baudRates.map(baud => <option key={baud} value={baud}>{baud} Baud</option>)}
      </select>
      <label title={t("Zeilen, mit denen Pins und Tasks an OpenMCI gemeldet werden")}><input type="checkbox" checked={usb.showRaw} onChange={event => usb.setShowRaw(event.target.checked)} /> {t("Diagnosezeilen")}</label>
      <button type="button" className="ghost" disabled={!usb.lines.length && !usb.partial} onClick={usb.clear}>{t("Leeren")}</button>
    </form>
    {error && <p role="alert" className="serial-error">{error}</p>}
    {usb.lines.length || usb.partial
      ? <div ref={output} className="log" translate="no" role="log" aria-live="off" tabIndex={0} onWheel={event => { if (event.deltaY < 0 && prefs.follow) change({ follow: false }); }}>
        {usb.lines.map(line => <Line key={line.id} at={line.at} text={line.text} times={prefs.times} />)}
        {usb.partial && <div>{usb.partial}</div>}
      </div>
      : <p className="panel-empty">{usb.active ? t("Warte auf serielle Daten …") : t("Wähle links einen USB-Port und klicke auf «Verbinden».")}{hint && <><br />{hint}</>}</p>}
  </div>;
}
