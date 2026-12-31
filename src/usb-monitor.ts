// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { SerialPort } from "./devices";
import { newRecorder, record, type Recorder } from "./plotter";
import { applyReport, parseBusLine, type BusData } from "./live-bus";
import type { SerialLine } from "./serial-text";
import { isDiagLine, parseCycle, parseTask, type CycleReport, type TaskReport } from "./diag-lines";

type Sample = { gpio: number; kind: "d" | "u" | "a" | "t"; value: number };
type Reading = Sample & { seen: number };
type Output = { gpio: number; kind: "D" | "P" | "A"; value: number | null };
type OutputReading = Output & { seen: number };
type SerialBatch = { samples: Sample[]; outputs: Output[]; armed: boolean | null; lines: string[]; partial?: string | null };
type Connection = { id: string; port: SerialPort; baud: number };

/** Connected through the USB port of the chip itself rather than a USB-to-serial converter. */
export function isNativeUsb({ properties }: SerialPort) {
  const id = (value?: string) => value?.replace(/^0x/i, "").toLowerCase();
  const product = id(properties.pid);
  return id(properties.vid) === "303a" || (id(properties.vid) === "2886" && (product === "0056" || product === "8056"));
}

export function useUsbMonitor(port?: SerialPort) {
  const [connection, setConnection] = useState<Connection>();
  const [connected, setConnected] = useState(false);
  const [readings, setReadings] = useState<Record<number, Reading>>({});
  const [outputs, setOutputs] = useState<Record<number, OutputReading>>({});
  const [armed, setArmed] = useState<{ value: boolean; seen: number }>();
  const [lines, setLines] = useState<SerialLine[]>([]);
  const lineId = useRef(0);
  /** Text the board sent without a line end, such as a prompt. */
  const [partial, setPartial] = useState("");
  const [tasks, setTasks] = useState<Record<string, TaskReport & { seen: number }>>({});
  const [cycles, setCycles] = useState<Record<string, CycleReport & { seen: number }>>({});
  /** What the test program reports about its interfaces, by their number. */
  const [buses, setBuses] = useState<Record<number, BusData>>({});
  /** Values for the plotter; new ones come with `now`. */
  const recorder = useRef(newRecorder());
  const [span, setSpan] = useState(10000);
  const spanNow = useRef(span);
  spanNow.current = span;
  /** Also lists the lines meant for OpenMCI. */
  const [showRaw, setShowRaw] = useState(false);
  const [now, setNow] = useState(0);
  const [status, setStatus] = useState("Getrennt");
  const [baud, setBaud] = useState(115200);

  function connect(target: SerialPort, rate = baud) {
    setConnected(false);
    setReadings({});
    setOutputs({});
    setArmed(undefined);
    setLines([]);
    setPartial("");
    setTasks({});
    setCycles({});
    setBuses({});
    recorder.current = newRecorder();
    setStatus("USB-Verbindung wird geöffnet …");
    setBaud(rate);
    setConnection({ id: crypto.randomUUID(), port: target, baud: rate });
  }

  async function disconnect() {
    setConnected(false);
    setArmed(undefined);
    setConnection(undefined);
    setStatus("Getrennt");
    if (connection) await invoke("close_live_pins", { sessionId: connection.id });
  }

  function toggle() {
    if (connection) void disconnect().catch(error => setStatus(String(error)));
    else if (port) connect(port);
  }

  useEffect(() => {
    if (!connection) return;
    const { id: sessionId, port: activePort, baud } = connection;
    const nativeUsb = isNativeUsb(activePort);
    let cancelled = false;
    let opened = false;
    let last = 0;
    let timer: ReturnType<typeof setTimeout>;
    const close = () => invoke("close_live_pins", { sessionId }).catch(() => undefined);
    function failed(error: unknown) {
      if (!cancelled) {
        setConnected(false);
        setStatus(String(error));
        setConnection(undefined);
      }
    }
    async function read() {
      try {
        const batch = await invoke<SerialBatch>("read_live_pins", { sessionId });
        if (cancelled) return;
        const seen = Date.now();
        setNow(seen);
        if (batch.samples.length) {
          setReadings(current => ({ ...current, ...Object.fromEntries(batch.samples.map(sample => [sample.gpio, { ...sample, seen }])) }));
        }
        if (batch.outputs.length) {
          setOutputs(current => ({ ...current, ...Object.fromEntries(batch.outputs.map(output => [output.gpio, { ...output, seen }])) }));
        }
        if (batch.armed !== null) setArmed({ value: batch.armed, seen });
        // Lines of one batch share the time since the last one.
        const since = Math.max(last, seen - 1000);
        last = seen;
        batch.lines.forEach((line, index) => record(recorder.current, line, since + (index + 1) / batch.lines.length * (seen - since), spanNow.current));
        const reports = batch.lines.map(parseTask).filter(report => report !== undefined);
        if (reports.length) setTasks(current => ({ ...current, ...Object.fromEntries(reports.map(report => [report.name, { ...report, seen }])) }));
        const times = batch.lines.map(parseCycle).filter(report => report !== undefined);
        if (times.length) setCycles(current => ({ ...current, ...Object.fromEntries(times.map(report => [report.name, { ...report, seen }])) }));
        const busReports = batch.lines.map(parseBusLine).filter(report => report !== undefined);
        if (busReports.length) setBuses(current => busReports.reduce((all, report) => applyReport(all, report, seen), current));
        if (batch.lines.length) {
          const added = batch.lines.map(text => ({ id: ++lineId.current, at: seen, text }));
          setLines(current => [...current.slice(-1000), ...added]);
          setPartial("");
        }
        if (typeof batch.partial === "string") setPartial(batch.partial);
        timer = setTimeout(read, 40);
      } catch (error) {
        failed(error);
      }
    }
    void invoke("open_live_pins", { sessionId, port: activePort, nativeUsb, baud }).then(() => {
      opened = true;
      if (cancelled) return close();
      setConnected(true);
      setStatus(`Verbunden · ${activePort.address}`);
      return read();
    }).catch(failed);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (opened) void close();
    };
  }, [connection]);

  useEffect(() => {
    if (connection && connection.port !== port) {
      setConnected(false);
      setConnection(undefined);
      setStatus("USB-Port geändert · getrennt");
    }
  }, [port, connection]);

  async function controlOutput(command: { action: "arm" | "release" } | { action: "set"; gpio: number; kind: "D" | "P" | "A"; value: number }
    | { action: "bus"; bus: number; address: number; read: number; data: number[] }) {
    if (!connection || !connected) throw new Error("Verbinde zuerst den USB-Port.");
    if (command.action === "release") setArmed(undefined);
    await invoke("control_live_output", { sessionId: connection.id, command });
  }

  /** Sends text to the board exactly as given, including its line end. */
  async function send(text: string) {
    if (!connection || !connected) throw new Error("Verbinde zuerst den USB-Port.");
    await invoke("send_live_text", { sessionId: connection.id, text });
  }

  return { active: !!connection, connected, readings, outputs,
    armed: connected && !!armed?.value && now - armed.seen <= 800,
    controlOutput, send, partial: showRaw || !partial.startsWith("CS_") ? partial : "", lines: showRaw ? lines : lines.filter(line => !isDiagLine(line.text)), showRaw, setShowRaw,
    plot: { recorder: recorder.current, span, setSpan, restart: (next: Recorder) => { recorder.current = next; } }, tasks, cycles,
    buses, clearBus: (bus: number) => setBuses(current => ({ ...current, [bus]: { ...current[bus], bytes: [], frames: [] } })), now, status, baud, setBaud, clear: () => { setLines([]); setPartial(""); }, toggle, connect, disconnect };
}

export type UsbMonitor = ReturnType<typeof useUsbMonitor>;
