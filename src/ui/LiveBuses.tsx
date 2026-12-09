// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { pinLabel, type BoardPins } from "../board-pins";
import { interfaceInfo } from "../generator";
import {
  busKey, busKinds, busLabel, busNames, busProblem, bytesHex, bytesText, canAdd, hex, isOptional, newBus, parseHex, signalsOf,
  type Bus, type BusData, type Signal,
} from "../live-bus";
import type { UsbMonitor } from "../usb-monitor";

/** Adds interfaces above the board; their signals are dragged onto pins, or clicked and then the pin. */
export function BusBar({ buses, change, placing, setPlacing, layout, nativeUsb, disabled }: {
  buses: Bus[]; change(buses: Bus[]): void; placing?: Signal; setPlacing(signal?: Signal): void; layout: BoardPins; nativeUsb: boolean; disabled: boolean;
}) {
  return <div className="bus-bar">
    <div className="pin-tools">
      <span>Neuer Anschluss</span>
      {busKinds.map(kind => {
        const free = canAdd(buses, kind, layout);
        return <button key={kind} disabled={disabled || !free} title={free ? undefined : `Der ${layout.chip} hat dafür keinen weiteren Anschluss.`}
          onClick={() => change([...buses, newBus(kind)])}>+ {busNames[kind]}</button>;
      })}
    </div>
    {buses.map((bus, index) => {
      const label = busLabel(buses, index);
      const info = interfaceInfo[bus.kind];
      const problem = busProblem(buses, index, layout, nativeUsb);
      return <div className="bus-row" key={index}>
        <strong>{label}</strong>
        {signalsOf(bus.kind).map(name => {
          const gpio = bus.pins[name];
          const chosen = placing?.bus === index && placing.name === name;
          return <button key={name} className="bus-signal" data-placed={gpio !== undefined} aria-pressed={chosen} disabled={disabled} draggable={!disabled}
            title="Auf einen Pin ziehen, oder hier und dann auf den Pin klicken"
            onDragStart={event => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", `${label} ${name.toUpperCase()}`);
              setPlacing({ bus: index, name });
            }}
            onDragEnd={() => setPlacing(undefined)}
            onClick={() => setPlacing(chosen ? undefined : { bus: index, name })}>
            <b>{name.toUpperCase()}</b> {gpio !== undefined ? pinLabel(layout, gpio) : isOptional(bus.kind, name) ? "freiwillig" : "auf Pin ziehen"}
          </button>;
        })}
        <select aria-label={`${label}: Geschwindigkeit`} value={bus.speed} disabled={disabled}
          onChange={event => change(buses.map((entry, at) => at === index ? { ...entry, speed: Number(event.target.value) } : entry))}>
          {info.speeds.map(speed => <option key={speed} value={speed}>{speed.toLocaleString("de-CH")} {info.unit}</option>)}
        </select>
        <button className="ghost" disabled={disabled} aria-label={`${label} entfernen`} onClick={() => { setPlacing(undefined); change(buses.filter((_, at) => at !== index)); }}>Entfernen</button>
        {problem && <small>{problem}</small>}
      </div>;
    })}
    {/* Lies over the board, so the pins stay where they are while dragging. */}
    {placing && <p className="bus-hint" role="status">Wähle einen leuchtenden Pin für {busLabel(buses, placing.bus)} {placing.name.toUpperCase()}. Abbrechen: das Signal nochmals anklicken.</p>}
  </div>;
}

const wiring: Record<Bus["kind"], string> = {
  uart: "RX kommt an TX des anderen Geräts und TX an dessen RX. Verbinde auch GND. Nur 3,3 V: RS232 und RS485 brauchen einen Wandler.",
  i2c: "SDA an SDA, SCL an SCL, dazu GND und 3,3 V. Die Leitungen brauchen Pull-up-Widerstände; auf fertigen Sensor-Modulen sind sie meist drauf.",
  spi: "SCK, MISO, MOSI und CS an die gleich beschrifteten Anschlüsse (manchmal SDO für MISO und SDI für MOSI), dazu GND und 3,3 V.",
  twai: "Der ESP braucht einen CAN-Transceiver, zum Beispiel SN65HVD230. Hier wird nur mitgelesen und der Empfang bestätigt.",
};
const stateTexts: Record<string, string> = {
  fail: "Dieser Anschluss liess sich auf dem ESP nicht starten.",
  lost: "Es kommen mehr Daten, als über USB weitergehen. Ein Teil fehlt.",
  frame: "Es kommen unlesbare Zeichen an. Meist stimmt die Baudrate nicht.",
};
const replyTexts: Record<number, string> = { 2: "Das Gerät antwortet nicht.", 5: "Der Bus reagiert nicht rechtzeitig." };

type Send = (address: number, read: number, data: number[]) => Promise<void>;
type CardProps = { data: BusData; send: Send; disabled: boolean };

/** Sends once, or every half second until it fails or is switched off. */
function useSender(disabled: boolean, action: () => Promise<void>) {
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(action);
  latest.current = action;
  async function once() {
    setError("");
    try {
      await latest.current();
    } catch (reason) {
      setRepeat(false);
      setError(String(reason));
    }
  }
  const run = useRef(once);
  run.current = once;
  useEffect(() => { if (disabled) setRepeat(false); }, [disabled]);
  useEffect(() => {
    if (!repeat) return;
    const timer = setInterval(() => void run.current(), 500);
    return () => clearInterval(timer);
  }, [repeat]);
  return { once, repeat, setRepeat, error, setError };
}

function needHex(text: string, what: string) {
  const bytes = parseHex(text);
  if (!bytes) throw new Error(`${what}: Schreibe Hex-Werte, zum Beispiel «6B 00».`);
  return bytes;
}

function Bytes({ bytes }: { bytes: number[] }) {
  return <p className="bus-value"><code>{bytes.map(byte => `0x${hex(byte)}`).join(" ") || "—"}</code>
    <span>dezimal {bytes.join(" ") || "—"}{bytes.length === 2 && ` · 16 Bit: ${bytes[0] * 256 + bytes[1]}`}</span></p>;
}

function Uart({ data, send, disabled, bus, clear }: CardProps & { bus: Bus; clear(): void }) {
  const [asHex, setAsHex] = useState(false);
  const [text, setText] = useState("");
  const [ending, setEnding] = useState("\r\n");
  const log = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const { once, error } = useSender(disabled, async () => {
    await send(0, 0, [...new TextEncoder().encode(text + ending)]);
    setText("");
  });
  useEffect(() => { if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [data.bytes, asHex]);
  return <>
    <pre ref={log} className="bus-log" aria-label="Empfangene Daten" onScroll={({ currentTarget: box }) => { follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}>
      {data.bytes.length ? asHex ? bytesHex(data.bytes) : bytesText(data.bytes) : "Noch nichts empfangen."}</pre>
    <div className="pin-tools">
      <button aria-pressed={!asHex} onClick={() => setAsHex(false)}>Text</button>
      <button aria-pressed={asHex} onClick={() => setAsHex(true)}>Hex</button>
      <button className="ghost" onClick={clear}>Leeren</button>
    </div>
    {bus.pins.tx === undefined ? <p className="live-note">Zum Senden braucht es auch TX.</p> : <form className="pin-tools" onSubmit={event => { event.preventDefault(); void once(); }}>
      <input aria-label="Text senden" placeholder="Text senden" value={text} maxLength={100} disabled={disabled} onChange={event => setText(event.target.value)} />
      <select aria-label="Zeilenende" value={ending} disabled={disabled} onChange={event => setEnding(event.target.value)}>
        <option value={"\r\n"}>mit CR+LF</option><option value={"\n"}>mit LF</option><option value="">ohne Zeilenende</option>
      </select>
      <button disabled={disabled || !(text + ending)}>Senden</button>
    </form>}
    {error && <p role="alert">{error}</p>}
  </>;
}

function I2c({ data, send, disabled }: CardProps) {
  const [address, setAddress] = useState<number>();
  const [register, setRegister] = useState("00");
  const [count, setCount] = useState(1);
  const [bytes, setBytes] = useState("");
  const target = address ?? (data.found?.length === 1 ? data.found[0] : undefined);
  const { once, repeat, setRepeat, error, setError } = useSender(disabled || target === undefined, () => {
    const start = needHex(register, "Register");
    return send(target!, count, start);
  });
  async function write() {
    setError("");
    try {
      await send(target!, 0, needHex(bytes, "Bytes"));
    } catch (reason) {
      setError(String(reason));
    }
  }
  const { found, reply } = data;
  const blocked = disabled || target === undefined;
  return <>
    {found === undefined ? <p role="status">Geräte werden gesucht …</p>
      : found === null ? <p className="pin-note">Der Bus reagiert nicht. Prüfe, ob SDA und SCL vertauscht sind und GND verbunden ist.</p>
      : !found.length ? <p className="pin-note">Kein Gerät gefunden. Prüfe Stromversorgung, Verkabelung und Pull-ups.</p>
      : found.length > 100 ? <p className="pin-note">Fast jede Adresse antwortet. Die Leitung SDA liegt wohl dauernd auf LOW.</p>
      : <div className="pin-tools"><span>Gefunden</span>{found.map(entry =>
        <button key={entry} aria-pressed={entry === target} onClick={() => { setRepeat(false); setAddress(entry); }}>0x{hex(entry)}</button>)}</div>}
    {target !== undefined && <>
      <form className="pin-tools" onSubmit={event => { event.preventDefault(); void once(); }}>
        <label>Register 0x <input className="bus-short" value={register} maxLength={5} placeholder="leer" disabled={disabled} onChange={event => setRegister(event.target.value)} /></label>
        <label>Anzahl Bytes <input className="bus-short" type="number" min={1} max={32} value={count} disabled={disabled} onChange={event => setCount(Math.min(32, Math.max(1, Math.round(Number(event.target.value)) || 1)))} /></label>
        <button disabled={blocked}>Lesen</button>
        <button type="button" aria-pressed={repeat} disabled={blocked} onClick={() => setRepeat(!repeat)}>{repeat ? "Anhalten" : "Laufend lesen"}</button>
      </form>
      <form className="pin-tools" onSubmit={event => { event.preventDefault(); void write(); }}>
        <input aria-label="Bytes schreiben" placeholder="Schreiben: Register, dann Werte, z. B. 6B 00" value={bytes} maxLength={100} disabled={disabled} onChange={event => setBytes(event.target.value)} />
        <button disabled={blocked || !bytes.trim()}>Schreiben</button>
      </form>
    </>}
    {reply && reply.address === target && (reply.error ? <p role="alert">{replyTexts[reply.error] ?? "Die Übertragung ist fehlgeschlagen."}</p>
      : reply.bytes.length ? <Bytes bytes={reply.bytes} /> : <p role="status">Geschrieben, das Gerät hat bestätigt.</p>)}
    {error && <p role="alert">{error}</p>}
  </>;
}

function Spi({ data, send, disabled }: CardProps) {
  const [mode, setMode] = useState(0);
  const [bytes, setBytes] = useState("9F 00 00 00");
  const { once, repeat, setRepeat, error } = useSender(disabled, () => send(mode, 0, needHex(bytes, "Bytes")));
  return <>
    <form className="pin-tools" onSubmit={event => { event.preventDefault(); void once(); }}>
      <input aria-label="Bytes senden" value={bytes} maxLength={100} disabled={disabled} onChange={event => setBytes(event.target.value)} />
      <select aria-label="SPI-Modus" value={mode} disabled={disabled} onChange={event => setMode(Number(event.target.value))}>
        {[0, 1, 2, 3].map(entry => <option key={entry} value={entry}>Modus {entry}</option>)}
      </select>
      <button disabled={disabled || !bytes.trim()}>Senden</button>
      <button type="button" aria-pressed={repeat} disabled={disabled} onClick={() => setRepeat(!repeat)}>{repeat ? "Anhalten" : "Laufend"}</button>
    </form>
    <p className="live-note">SPI liest und sendet gleichzeitig: Hänge für jedes Byte, das du lesen willst, ein «00» an.</p>
    {data.reply && <Bytes bytes={data.reply.bytes} />}
    {error && <p role="alert">{error}</p>}
  </>;
}

function Can({ data }: { data: BusData }) {
  if (!data.frames.length) return <p>Noch keine Nachricht empfangen.</p>;
  return <table className="data-table"><thead><tr><th>ID</th><th>Daten</th><th>Anzahl</th></tr></thead>
    <tbody>{data.frames.map(frame => <tr key={frame.id}><td><code>0x{frame.id.replace("x", "")}</code></td><td><code>{bytesHex(frame.bytes) || "—"}</code></td><td>{frame.count}</td></tr>)}</tbody></table>;
}

/** One card per interface with the data the test program reports for it. */
export function BusCards({ buses, usb, layout, nativeUsb, disabled }: {
  buses: Bus[]; usb: UsbMonitor; layout: BoardPins; nativeUsb: boolean; disabled: boolean;
}) {
  return <>{buses.map((bus, index) => {
    const label = busLabel(buses, index);
    const key = busKey(bus);
    const entry = Object.entries(usb.buses).find(([, data]) => data.key === key && usb.now - data.seen <= 3000);
    const running = usb.connected ? entry : undefined;
    const problem = busProblem(buses, index, layout, nativeUsb);
    const number = Number(running?.[0]);
    const data = running?.[1];
    const send: Send = (address, read, bytes) => usb.controlOutput({ action: "bus", bus: number, address, read, data: bytes });
    const props = { send, disabled: disabled || !data || data.state === "fail" };
    return <section className="bus-card" key={`${index}-${bus.kind}`} aria-label={label}>
      <h3>{label}{data && data.state !== "fail" && <span className="live-dot" aria-label="läuft" />}</h3>
      {problem ? <p>{problem}</p> : !data ? <p>{usb.connected ? "Noch nicht im Testprogramm. Lade es mit «Testprogramm starten» neu." : "Verbinde den USB-Port und starte das Testprogramm."}</p> : <>
        {stateTexts[data.state] && <p className="pin-note" role="status">{stateTexts[data.state]}</p>}
        {bus.kind === "uart" ? <Uart data={data} {...props} bus={bus} clear={() => usb.clearBus(number)} />
          : bus.kind === "i2c" ? <I2c data={data} {...props} />
          : bus.kind === "spi" ? <Spi data={data} {...props} /> : <Can data={data} />}
      </>}
      <details><summary>Verkabelung</summary><p>{wiring[bus.kind]}</p></details>
    </section>;
  })}</>;
}
