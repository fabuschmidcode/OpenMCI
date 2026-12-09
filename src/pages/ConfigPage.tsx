// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { layoutFor, pinLabel, type Pins } from "../board-pins";
import type { Device } from "../devices";
import { peerName } from "../espnow";
import { generate, peersOf } from "../generated";
import {
  emptyGenerator, hasTasks, interfaceInfo, missingFunctions, newTask, readGenerator, taskLabels,
  type Generator, type Interface, type InterfaceKind, type Task, type TaskKind,
} from "../generator";
import { builtInProfiles, optimizeLabels, type BoardProfile, type BuildProfile, type ProjectSettings } from "../project";
import { Icon } from "../ui/icons";
import { CycleTimes, freeName, replaceAt, ResourcesCard, TaskFields } from "../ui/TaskFields";
import { PartsTab } from "./PartsTab";
import { WifiTab } from "./WifiTab";
import { findVariables, type Variable } from "../variables";

type BoardOption = { option: string; option_label: string; values: { value: string; value_label: string; selected: boolean }[] };
type Tab = "build" | "hardware" | "parts" | "tasks" | "espnow" | "wifi" | "variables";
const tabs: [Tab, string][] = [["build", "Build"], ["hardware", "Schnittstellen"], ["parts", "Bauteile"], ["tasks", "Tasks"], ["espnow", "ESP-NOW"], ["wifi", "WLAN-Update"], ["variables", "Variablen"]];

type Props = {
  settings: ProjectSettings; change(next: ProjectSettings): void;
  board: BoardProfile; pins: Pins; devices: Device[];
  /** Text of every file of the sketch. */
  readSources(): Promise<{ path: string; text: string }[]>;
  addFunctions(tasks: Task[]): void; mainSource: string;
  /** Shows the task blocks in the editor. */
  openBlocks(): void;
  openAt(path: string, line: number): void;
  /** Main file of the sketch. */
  path: string;
  wifi: { openSecrets(file: string): Promise<void>; upload(address: string): Promise<void>; reason?: string };
  busy: boolean; run(action: () => Promise<void>): void; setStatus(text: string): void;
};

/** Build options, interfaces, tasks and ESP-NOW of the open sketch. Saving the sketch writes the code. */
export function ConfigPage(props: Props) {
  const { settings, change, board, pins, devices, busy } = props;
  const [tab, setTab] = useState<Tab>("build");
  const generator = readGenerator(settings.generator);
  const setGenerator = (next: Partial<Generator>) => change({ ...settings, generator: { ...emptyGenerator, ...generator, ...next } });
  const result = generate(generator, { board: board.id, fqbn: board.fqbn, pins }, peersOf(generator, devices));
  const preview = Object.entries(result.files).filter(([, text]) => text);

  return <div className="page">
    <header className="page-head">
      <h1>Konfiguration</h1>
      <p>Einstellungen für diesen Sketch. Beim Speichern (Ctrl+S) schreibt OpenMCI den Code in eigene Dateien. Dein eigener Code bleibt unverändert.</p>
    </header>
    <div className="page-tabs" role="tablist">
      {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    {tab !== "build" && tab !== "variables" && <>
      {result.errors.length > 0 && <div className="callout danger" role="alert"><Icon name="alert" size={16} /><ul>{result.errors.map(text => <li key={text}>{text}</li>)}</ul></div>}
      {result.warnings.length > 0 && <div className="callout warn"><Icon name="alert" size={16} /><ul>{result.warnings.map(text => <li key={text}>{text}</li>)}</ul></div>}
    </>}
    {tab === "build" && <BuildTab {...props} />}
    {tab === "hardware" && <HardwareTab generator={generator} set={setGenerator} board={board} pins={pins} busy={busy} />}
    {tab === "parts" && <PartsTab generator={generator} set={setGenerator} {...props} />}
    {tab === "wifi" && <WifiTab generator={generator} set={setGenerator} {...props} openSecrets={props.wifi.openSecrets} upload={props.wifi.upload} uploadReason={result.errors[0] ?? props.wifi.reason} />}
    {tab === "tasks" && <TasksTab generator={generator} set={setGenerator} {...props} />}
    {tab === "espnow" && <EspNowTab generator={generator} set={setGenerator} devices={devices} own={settings.device} busy={busy} />}
    {tab === "variables" && <VariablesTab {...props} />}
    {tab !== "build" && tab !== "variables" && preview.length > 0 && <section className="card">
      <div className="card-head"><h2>Erzeugter Code</h2></div>
      {preview.map(([name, text]) => <details key={name}><summary>{name}</summary><pre className="code-preview">{text}</pre></details>)}
    </section>}
  </div>;
}

function BuildTab({ settings, change, board, busy, run, setStatus }: Props) {
  const [options, setOptions] = useState<BoardOption[]>();
  const [missing, setMissing] = useState<string[]>();
  const profiles = settings.profiles ?? [];
  const active = settings.activeProfile ?? "";
  const own = profiles.findIndex(profile => profile.name === active);
  const chosen = settings.boardOptions?.[board.id] ?? {};
  const libraries = Object.entries(settings.libraries ?? {});
  const setProfiles = (next: BuildProfile[], selected = active) => change({ ...settings, profiles: next, activeProfile: selected });
  const setOption = (name: string, value: string) => {
    const { [name]: _old, ...rest } = chosen;
    change({ ...settings, boardOptions: { ...settings.boardOptions, [board.id]: value ? { ...rest, [name]: value } : rest } });
  };
  return <>
    <section className="card">
      <div className="card-head"><h2>Build-Profil</h2></div>
      <div className="pin-tools">
        <label>Profil <select value={active} disabled={busy} onChange={event => change({ ...settings, activeProfile: event.target.value })}>
          <option value="">Normal (wie das Boardpaket)</option>
          {builtInProfiles.filter(entry => !profiles.some(profile => profile.name === entry.name)).map(entry => <option key={entry.name} value={entry.name}>{entry.label}</option>)}
          {profiles.map(profile => <option key={profile.name}>{profile.name}</option>)}
        </select></label>
        <button disabled={busy} onClick={() => {
          let name = "Eigenes Profil";
          for (let number = 2; profiles.some(profile => profile.name === name); number++) name = `Eigenes Profil ${number}`;
          setProfiles([...profiles, { name, optimize: "standard", flags: "" }], name);
        }}>Eigenes Profil anlegen</button>
      </div>
      {own >= 0 && <div className="device-form">
        <label>Name <input value={profiles[own].name} maxLength={40} disabled={busy} onChange={event => {
          const name = event.target.value;
          if (!profiles.some((profile, at) => at !== own && profile.name === name)) setProfiles(replaceAt(profiles, own, { ...profiles[own], name }), name);
        }} /></label>
        <label>Optimierung <select value={profiles[own].optimize} disabled={busy} onChange={event => setProfiles(replaceAt(profiles, own, { ...profiles[own], optimize: event.target.value as BuildProfile["optimize"] }))}>
          {Object.entries(optimizeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Weitere Compiler-Schalter <input value={profiles[own].flags ?? ""} placeholder="-DMEIN_WERT=1 -Wall" disabled={busy} onChange={event => setProfiles(replaceAt(profiles, own, { ...profiles[own], flags: event.target.value }))} /></label>
        <div className="pin-tools"><button className="danger" disabled={busy} onClick={() => setProfiles(replaceAt(profiles, own, undefined), "")}>Profil löschen</button></div>
      </div>}
    </section>
    <section className="card">
      <div className="card-head"><h2>Board-Optionen</h2>
        <button disabled={busy || !board.id} onClick={() => run(async () => { setOptions(await invoke<BoardOption[]>("board_options", { board: board.id })); })}>{options ? "Neu laden" : "Optionen laden"}</button></div>
      <p className="muted">Partitionen, Flash, PSRAM und Ähnliches. Ohne Auswahl gilt die Vorgabe des Boards «{board.name}».</p>
      {!options && Object.entries(chosen).map(([name, value]) => <p key={name}>{name}: <strong>{value}</strong></p>)}
      {options?.length === 0 && <p>Dieses Board hat keine Optionen.</p>}
      {options && <div className="device-form">{options.map(option => <label key={option.option}>{option.option_label}
        <select value={chosen[option.option] ?? ""} disabled={busy} onChange={event => setOption(option.option, event.target.value)}>
          <option value="">Vorgabe ({option.values.find(value => value.selected)?.value_label ?? "Board"})</option>
          {option.values.map(value => <option key={value.value} value={value.value}>{value.value_label}</option>)}
        </select></label>)}</div>}
    </section>
    <section className="card">
      <div className="card-head"><h2>Feste Bibliotheksversionen</h2>
        {libraries.length > 0 && <button disabled={busy} onClick={() => run(async () => {
          const list = await invoke<string[]>("missing_library_versions", { libraries: settings.libraries });
          for (const entry of list) {
            const at = entry.lastIndexOf("@");
            setStatus(`${entry} wird geladen …`);
            await invoke("store_library_version", { name: entry.slice(0, at), version: entry.slice(at + 1) });
          }
          setMissing(await invoke<string[]>("missing_library_versions", { libraries: settings.libraries }));
          setStatus(list.length ? "Bibliotheksversionen geladen" : "Alle Bibliotheksversionen sind vorhanden");
        })}>Fehlende herunterladen</button>}</div>
      {!libraries.length && <p className="muted">Dieser Sketch nimmt die installierten Versionen. Unter «Bibliotheken» kannst du eine Version festlegen.</p>}
      {libraries.map(([name, version]) => <div className="board-row" key={name}>
        <div><strong>{name}</strong><p className="muted">Version {version}{missing?.includes(`${name}@${version}`) ? " · fehlt auf diesem PC" : ""}</p></div>
        <button disabled={busy} onClick={() => { const { [name]: _removed, ...rest } = settings.libraries ?? {}; change({ ...settings, libraries: rest }); }}>Lösen</button>
      </div>)}
    </section>
  </>;
}

type GeneratorTab = { generator: Generator; set(next: Partial<Generator>): void; busy: boolean };

function HardwareTab({ generator, set, board, pins, busy }: GeneratorTab & { board: BoardProfile; pins: Pins }) {
  const layout = layoutFor(board.id);
  const entries = generator.interfaces;
  const update = (index: number, next: Interface | undefined) => set({ interfaces: replaceAt(entries, index, next) });
  function pinField(entry: Interface, index: number, signal: string) {
    const value = entry.pins[signal];
    const set = (gpio: number | undefined) => {
      const { [signal]: _old, ...rest } = entry.pins;
      update(index, { ...entry, pins: gpio === undefined || Number.isNaN(gpio) ? rest : { ...rest, [signal]: gpio } });
    };
    const label = signal.toUpperCase();
    if (!layout) return <label key={signal}>{label} (GPIO) <input type="number" min={0} max={56} value={value ?? ""} disabled={busy} onChange={event => set(event.target.valueAsNumber)} /></label>;
    const list = [...layout.editable, ...entry.kind === "uart" ? layout.uart.filter(pin => !layout.editable.includes(pin)) : []];
    const taken = (pin: number) => !!pins[pin] || entries.some((other, at) => Object.entries(other.pins).some(([key, used]) => used === pin && (at !== index || key !== signal)));
    return <label key={signal}>{label} <select value={value ?? ""} disabled={busy} onChange={event => set(event.target.value === "" ? undefined : Number(event.target.value))}>
      <option value="">Pin wählen</option>
      {list.map(pin => <option key={pin} value={pin} disabled={pin !== value && taken(pin)}>{pinLabel(layout, pin)}{pin !== value && taken(pin) ? " (belegt)" : ""}</option>)}
    </select></label>;
  }
  return <>
    <section className="card">
      <div className="card-head"><h2>Schnittstellen</h2></div>
      <p className="muted">OpenMCI startet die Schnittstelle am Anfang von setup(). Im Sketch verwendest du sie über ihren Namen, zum Beispiel <code>core_studio::sensoren</code>.</p>
      <div className="pin-tools">{(Object.keys(interfaceInfo) as InterfaceKind[]).map(kind => <button key={kind} disabled={busy || !hasTasks(board.fqbn)} onClick={() => set({ interfaces: [...entries, {
        kind, name: freeName({ i2c: "i2c_bus", spi: "spi_bus", uart: "seriell", twai: "can_bus" }[kind], generator), pins: {}, speed: interfaceInfo[kind].speed }] })}>+ {interfaceInfo[kind].label}</button>)}</div>
      {entries.map((entry, index) => {
        const info = interfaceInfo[entry.kind];
        return info && <div className="device-form" key={index}>
          <label>{info.label} · Name <input value={entry.name} maxLength={15} disabled={busy} onChange={event => update(index, { ...entry, name: event.target.value })} /></label>
          {info.pins.map(signal => pinField(entry, index, signal))}
          <label>Geschwindigkeit <select value={entry.speed} disabled={busy} onChange={event => update(index, { ...entry, speed: Number(event.target.value) })}>
            {info.speeds.map(speed => <option key={speed} value={speed}>{speed.toLocaleString("de-CH")} {info.unit}</option>)}
          </select></label>
          {entry.kind === "twai" && <p className="muted">CAN braucht zusätzlich einen Transceiver-Baustein zwischen ESP und Bus.</p>}
          <div className="pin-tools"><button className="danger" disabled={busy} onClick={() => update(index, undefined)}>Entfernen</button></div>
        </div>;
      })}
    </section>
    <section className="card">
      <div className="card-head"><h2>Diagnose im Programm</h2></div>
      <label className="setup-choice"><input type="checkbox" checked={generator.diagnostics} disabled={busy || !hasTasks(board.fqbn)} onChange={event => set({ diagnostics: event.target.checked })} />
        Pins, Tasks und Zykluszeiten über USB melden</label>
      <p className="muted">Damit siehst du in «Live-Pins» die Werte deines eigenen Programms, ohne Testprogramm. Du kannst Digitalpins für höchstens eine Minute von Hand übersteuern. Liest dein Programm selbst von Serial, lass das aus.</p>
    </section>
  </>;
}

function TasksTab({ generator, set, board, busy, readSources, addFunctions, openBlocks, run, setStatus }: GeneratorTab & Props) {
  const { tasks } = generator;
  const rtos = hasTasks(board.fqbn);
  // Tasks with blocks and a flow are more than a name; the editor keeps all of it in step.
  const inBlocks = generator.rtos || generator.flow.length > 0;
  const add = (kind: TaskKind) => set({ tasks: [...tasks, newTask(freeName({ cyclic: "zyklus", event: "ereignis", once: "einmalig" }[kind], generator), kind)] });
  return <>
    <section className="card">
      <div className="card-head"><h2>Tasks</h2></div>
      {inBlocks ? <>
        <p className="muted">Dieser Sketch arbeitet mit FreeRTOS-Blöcken. Seine Tasks und ihre Abfolge bearbeitest du im Code-Editor.</p>
        <div className="pin-tools"><button className="primary" disabled={busy} onClick={openBlocks}>Blöcke öffnen</button></div>
      </> : <>
        <p className="muted">{rtos ? "Ein Task läuft neben loop() her. Du schreibst nur die Funktion mit seinem Namen." : "Auf diesem Board laufen zyklische Funktionen nacheinander aus loop()."}</p>
        <div className="pin-tools">
          {(Object.keys(taskLabels) as TaskKind[]).filter(kind => rtos || kind === "cyclic").map(kind => <button key={kind} disabled={busy} onClick={() => add(kind)}>+ {taskLabels[kind]}</button>)}
          {tasks.length > 0 && <button className="primary" disabled={busy} onClick={() => run(async () => {
            const missing = missingFunctions(tasks, (await readSources()).map(file => file.text));
            if (missing.length) addFunctions(missing);
            else setStatus("Alle Funktionen sind schon im Sketch");
          })}>Fehlende Funktionen in den Sketch einfügen</button>}
        </div>
        {tasks.map((task, index) => <div className="device-form" key={index}>
          <label>{taskLabels[task.kind]} · Funktionsname <input value={task.name} maxLength={15} disabled={busy} onChange={event => {
            const name = event.target.value;
            set({ tasks: tasks.map((other, at) => at === index ? { ...other, name } : other.next && other.next === task.name ? { ...other, next: name } : other) });
          }} /></label>
          <TaskFields task={task} generator={generator} board={board} busy={busy} change={next => set({ tasks: replaceAt(tasks, index, next) })}>
            <button className="danger" disabled={busy} onClick={() => set({ tasks: replaceAt(tasks, index, undefined) })}>Entfernen</button>
          </TaskFields>
        </div>)}
        <CycleTimes />
      </>}
    </section>
    {rtos && <ResourcesCard generator={generator} set={set} busy={busy} />}
  </>;
}

function EspNowTab({ generator, set, devices, own, busy }: GeneratorTab & { devices: Device[]; own?: string }) {
  const others = devices.filter(device => device.uid !== own);
  return <section className="card">
    <div className="card-head"><h2>ESP-NOW-Gegenstellen</h2></div>
    <p className="muted">Wähle die Geräte, mit denen dieser Sketch funkt. OpenMCI trägt ihre MAC-Adressen ein und startet ESP-NOW.</p>
    {!others.length && <p>Noch keine anderen Geräte erfasst. Erfasse sie unter «Meine Geräte».</p>}
    {others.map(device => <label className="setup-choice" key={device.uid}>
      <input type="checkbox" checked={generator.peers.includes(device.uid)} disabled={busy} onChange={event => set({ peers: event.target.checked ? [...generator.peers, device.uid] : generator.peers.filter(uid => uid !== device.uid) })} />
      {device.name} <span className="muted">{device.id} · {device.stationMac || "MAC unbekannt"}</span></label>)}
    {generator.peers.filter(uid => !devices.some(device => device.uid === uid)).map(uid => <p key={uid} className="callout warn">Ein gewähltes Gerät gibt es nicht mehr.
      <button className="ghost" onClick={() => set({ peers: generator.peers.filter(entry => entry !== uid) })}>Entfernen</button></p>)}
    {generator.peers.length > 0 && <>
      <h3>So benutzt du es</h3>
      <pre className="code-preview">{`// Senden
core_studio_espnow::send(core_studio_espnow::${peerName(devices.find(device => device.uid === generator.peers[0])?.name ?? "ESP")}, wert);
core_studio_espnow::sendAll(wert);

// Empfangen: Funktion in setup() anmelden
core_studio_espnow::onReceive([](const uint8_t *mac, const uint8_t *data, int length) {
  // data enthält length Bytes
});`}</pre>
      <p className="muted">Das Programm des anderen Geräts braucht dieses Gerät ebenfalls als Gegenstelle.</p>
    </>}
  </section>;
}

function VariablesTab({ readSources, openAt, busy, run }: Props) {
  const [variables, setVariables] = useState<Variable[]>();
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const load = async () => setVariables((await readSources()).filter(file => !/core_studio_(config|diag|espnow|parts|ota)\.h$/.test(file.path)).flatMap(file => findVariables(file.path, file.text)));
  return <section className="card">
    <div className="card-head"><h2>Variablen im Sketch</h2><button disabled={busy} onClick={() => run(load)}>{variables ? "Neu lesen" : "Variablen suchen"}</button></div>
    <p className="muted">Zeigt globale Variablen und Konstanten aus allen Dateien. Variablen in Funktionen sind nicht dabei.</p>
    {variables && <input className="board-search" placeholder="Filtern" aria-label="Variablen filtern" value={query} onChange={event => setQuery(event.target.value)} />}
    {variables?.length === 0 && <p>Keine globalen Variablen gefunden.</p>}
    {variables && variables.length > 0 && <table className="data-table">
      <thead><tr><th>Name</th><th>Typ</th><th>Startwert</th><th>Ort</th></tr></thead>
      <tbody>{variables.filter(entry => `${entry.name} ${entry.type}`.toLowerCase().includes(wanted)).map(entry => <tr key={`${entry.path}:${entry.line}:${entry.name}`}>
        <td><strong>{entry.name}</strong></td><td>{entry.type}</td><td>{entry.value}</td>
        <td><button className="ghost" disabled={busy} onClick={() => openAt(entry.path, entry.line)}>{entry.path.split(/[\\/]/).at(-1)}:{entry.line}</button></td>
      </tr>)}</tbody>
    </table>}
  </section>;
}
