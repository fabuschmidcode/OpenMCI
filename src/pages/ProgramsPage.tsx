// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { ask, open as pickFile } from "../dialogs";
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from "react";
import boards from "../boards.json";
import { Comparer, type Side } from "../compare-view";
import { deviceCaption } from "../device-target";
import type { Device } from "../devices";
import { canMoveTo, isInside, joinPath, leafName, namesIn, nextVersionName, parentFolder, projectNameError, showPath, sortVersions } from "../library";
import type { ProjectGroup, Sketch } from "../project";
import { Icon, projectIcon, projectIcons } from "../ui/icons";
import { MultiFlash, type MultiFlashProps } from "./MultiFlash";
import { Timeline } from "../versions-view";

type Shared = {
  groups: ProjectGroup[];
  /** Paths of all folders that group projects. */
  folders: string[];
  devices: Device[];
  /** Path of the sketch in the editor, if one is open. */
  sketchPath: string | undefined;
  busy: boolean;
  /** Changes whenever the history must be read again. */
  versionsKey: number;
  select(project: string): void;
  /** Folder shown while no project is selected; "" is the library itself. */
  folder: string;
  setFolder(folder: string): void;
  run(action: () => Promise<void>): void;
  refresh(): Promise<void>;
  /** Asks if unsaved work in one of these sketches would be lost. */
  canChangeSketch(paths: string[]): Promise<boolean>;
  show(next: Sketch, message: string): Promise<void>;
  showEditor(): void;
  /** Saves all open files of these sketches. */
  saveOpen(paths: string[]): Promise<void>;
  setStatus(text: string): void;
  currentSource(path: string): Promise<string>;
  restore(project: string, version: string, paths: string[], target?: string): Promise<void>;
  /** Opens the dialog for a new sketch in a project; without a project for a new project in `folder`. */
  newSketch(project?: string, folder?: string): void;
  /** Closes the editor if it shows one of these sketches. */
  closeSketch(paths: string[]): Promise<void>;
  /** Writes the documentation file of a project. */
  document(group: ProjectGroup): Promise<void>;
  /** Binds a sketch to a registered ESP, or to none. */
  assignDevice(path: string, uid?: string): Promise<void>;
  /** Opens the page where a new ESP is registered. */
  showDevices(): void;
  /** Ports and reporting for building or flashing all sketches of a project. */
  multi: Omit<MultiFlashProps, "devices" | "busy" | "run">;
};

const count = (amount: number, one: string, many: string) => `${amount} ${amount === 1 ? one : many}`;
const reveal = (item?: string) => invoke("reveal_library", { group: item || null });

/** "Projekte / ESP / Funk" with every part but the last as a link. With `target` the links also take dragged items. */
function Crumbs({ item, open, target }: { item: string; open(folder: string): void; target?(folder: string): object }) {
  const parts = item ? item.split("/") : [];
  return <nav className="crumbs" aria-label="Pfad">
    {item ? <button className="include-link" {...target?.("")} onClick={() => open("")}>Projekte</button> : <span>Projekte</span>}
    {parts.map((part, index) => {
      const folder = parts.slice(0, index + 1).join("/");
      return <span className="crumb" key={index}><span aria-hidden="true">/</span>
        {index < parts.length - 1 ? <button className="include-link" {...target?.(folder)} onClick={() => open(folder)}>{part}</button> : <span>{part}</span>}
      </span>;
    })}
  </nav>;
}

/** Moves or renames a project or folder. Sketches inside get a new path, so an open one is saved and closed first. */
function useMove({ groups, saveOpen, closeSketch, refresh, setStatus }: Shared) {
  async function relocate(item: string, command: string, args: object, message: string) {
    const paths = groups.filter(group => isInside(group.name, item)).flatMap(group => group.targets.map(target => target.path));
    await saveOpen(paths);
    const moved = await invoke<string>(command, { item, ...args });
    await closeSketch(paths);
    await refresh();
    setStatus(message);
    return moved;
  }
  return {
    move: (item: string, destination: string) => relocate(item, "move_library_item", { destination },
      `«${leafName(item)}» nach «${destination ? showPath(destination) : "Projekte"}» verschoben`),
    rename: (item: string, name: string) => relocate(item, "rename_library_item", { name }, `«${leafName(item)}» heisst jetzt «${name}»`),
  };
}

/** Copies a project or folder next to itself and returns the path of the copy. */
function useDuplicate({ refresh, setStatus }: Shared) {
  return async (item: string) => {
    const copy = await invoke<string>("copy_library_item", { item });
    await refresh();
    setStatus(`«${leafName(item)}» als «${leafName(copy)}» dupliziert`);
    return copy;
  };
}

// Pictures already read, by project and state, so cards do not load them again on every visit.
const covers = new Map<string, Promise<string | null>>();

/** The cover picture of a project; nothing while it loads or if there is none. */
function Cover({ group, className }: { group: ProjectGroup; className: string }) {
  const key = group.cover ? `${group.name}|${group.cover}` : "";
  const [shown, setShown] = useState<{ key: string; address: string }>();
  useEffect(() => {
    if (!key) return;
    let current = true;
    if (!covers.has(key)) covers.set(key, invoke<string | null>("project_cover", { group: group.name }).catch(() => null));
    void covers.get(key)!.then(address => { if (current && address) setShown({ key, address }); });
    return () => { current = false; };
  }, [key]);
  return key && shown?.key === key ? <img className={className} src={shown.address} alt="" draggable={false} /> : null;
}

/** A button that opens the choice of symbol and cover picture of a project. */
function LookControl({ group, busy, run, refresh, setStatus }: Pick<Shared, "busy" | "run" | "refresh" | "setStatus"> & { group: ProjectGroup }) {
  const [open, setOpen] = useState(false);
  const chosen = projectIcon(group.icon);
  const change = (action: () => Promise<unknown>, message: string) => run(async () => { await action(); await refresh(); setStatus(message); });
  const setIcon = (icon: string | null) => change(() => invoke("set_project_icon", { group: group.name, icon }), icon ? "Symbol gesetzt" : "Symbol entfernt");
  return <>
    <button className="icon-btn" disabled={busy} title="Symbol und Titelbild" aria-label="Symbol und Titelbild" aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Icon name="image" /></button>
    {open && <div className="move-row look-row">
      <div className="icon-choice" role="group" aria-label="Symbol">
        {projectIcons.map(entry => <button key={entry.name} className="icon-btn" disabled={busy} title={entry.label} aria-label={entry.label}
          aria-pressed={chosen === entry.name} onClick={() => setIcon(chosen === entry.name ? null : entry.name)}><Icon name={entry.name} /></button>)}
      </div>
      <button disabled={busy} onClick={() => run(async () => {
        const source = await pickFile({ multiple: false, filters: [{ name: "Bilder", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
        if (typeof source !== "string") return;
        await invoke("set_project_cover", { group: group.name, source });
        await refresh();
        setStatus("Titelbild gesetzt");
      })}><Icon name="image" size={16} />{group.cover ? "Anderes Titelbild" : "Titelbild wählen"}</button>
      {group.cover && <button className="ghost" disabled={busy}
        onClick={() => change(() => invoke("set_project_cover", { group: group.name, source: null }), "Titelbild entfernt")}>Titelbild entfernen</button>}
      <button className="ghost" onClick={() => setOpen(false)}>Schliessen</button>
    </div>}
  </>;
}

type RenameProps ={ item: string; taken: string[]; busy: boolean; rename(name: string): void };

/** A row to give an item a new name. `taken` are the names next to it. */
function RenameForm({ item, taken, busy, rename, close }: RenameProps & { close(): void }) {
  const current = leafName(item);
  const [name, setName] = useState(current);
  const next = name.trim();
  const error = next && next !== current ? projectNameError(next, taken.filter(entry => entry !== current)) : undefined;
  return <form className="move-row" onSubmit={event => {
    event.preventDefault();
    if (!next || error) return;
    close();
    if (next !== current) rename(next);
  }} onKeyDown={event => { if (event.key === "Escape") close(); }}>
    <label>Neuer Name für «{current}» <input autoFocus maxLength={64} value={name} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /></label>
    <button type="submit" className="primary" disabled={busy || !next || !!error}>Umbenennen</button>
    <button type="button" className="ghost" onClick={close}>Abbrechen</button>
    {error && <span className="field-error">{error}</span>}
  </form>;
}

/** A button that opens the row to rename an item. */
function RenameControl(props: RenameProps) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="icon-btn" disabled={props.busy} title="Umbenennen" aria-label="Umbenennen" aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Icon name="edit" /></button>
    {open && <RenameForm {...props} close={() => setOpen(false)} />}
  </>;
}

type MenuEntry = { label: string; icon: Parameters<typeof Icon>[0]["name"]; disabled?: boolean; title?: string; act(): void };

/** The menu of a right click. It closes on a choice, a click elsewhere or Escape. */
function ContextMenu({ x, y, entries, close }: { x: number; y: number; entries: MenuEntry[]; close(): void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") return close();
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1);
      buttons[(index + buttons.length) % buttons.length]?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);
  // Kept inside the window near its right and lower edge.
  const left = Math.max(4, Math.min(x, window.innerWidth - 230));
  const top = Math.max(4, Math.min(y, window.innerHeight - entries.length * 34 - 16));
  return <div ref={menu} className="context-menu" role="menu" style={{ left, top }}>
    {entries.map(entry => <button key={entry.label} role="menuitem" disabled={entry.disabled} title={entry.title}
      onClick={() => { close(); entry.act(); }}><Icon name={entry.icon} size={15} />{entry.label}</button>)}
  </div>;
}

/** A button that opens a row to pick the folder an item moves to. */
function MoveControl({ item, folders, busy, move }: { item: string; folders: string[]; busy: boolean; move(destination: string): void }) {
  const [open, setOpen] = useState(false);
  const here = parentFolder(item);
  const choices = ["", ...folders].filter(folder => folder !== here && !isInside(folder, item));
  const [destination, setDestination] = useState<string>();
  const chosen = destination !== undefined && choices.includes(destination) ? destination : choices[0];
  return <>
    <button className="icon-btn" disabled={busy} title="In einen anderen Ordner verschieben" aria-label="Verschieben" aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Icon name="move" /></button>
    {open && <div className="move-row">
      {choices.length ? <>
        <label>Verschieben nach <select value={chosen} onChange={event => setDestination(event.target.value)}>
          {choices.map(folder => <option key={folder} value={folder}>{folder ? showPath(folder) : "Projekte (oberste Ebene)"}</option>)}
        </select></label>
        <button className="primary" disabled={busy} onClick={() => { setOpen(false); move(chosen); }}>Verschieben</button>
      </> : <span className="muted">Es gibt noch keinen anderen Ordner. Lege zuerst einen an.</span>}
      <button className="ghost" onClick={() => setOpen(false)}>Abbrechen</button>
    </div>}
  </>;
}

const newDevice = "@new";

/** The ESP of a sketch, chosen right on its card. */
function DevicePicker({ target, devices, busy, run, assignDevice, showDevices, multi }: Pick<Shared, "devices" | "busy" | "run" | "assignDevice" | "showDevices" | "multi">
  & { target: ProjectGroup["targets"][number] }) {
  const known = devices.some(device => device.uid === target.device);
  const portOf = (uid: string) => multi.ports.find(port => multi.uidOn(port, multi.ports) === uid)?.address;
  return <label className="device-picker" data-empty={!target.device} title="Klicken, um diesem Sketch einen ESP fest zuzuordnen">
    <Icon name="devices" size={15} />
    <select aria-label={`ESP für ${target.name}`} disabled={busy} value={target.device ?? ""} onChange={event => {
      const uid = event.target.value;
      if (uid === newDevice) showDevices();
      else run(() => assignDevice(target.path, uid || undefined));
    }}>
      <option value="">{target.device ? "Kein fester ESP" : "ESP zuordnen …"}</option>
      {devices.map(device => {
        const port = portOf(device.uid);
        return <option key={device.uid} value={device.uid}>{deviceCaption(device)}{port ? ` · ${port}` : ""}</option>;
      })}
      {target.device && !known && <option value={target.device}>Unbekanntes Gerät</option>}
      <option value={newDevice}>Neuen ESP erfassen …</option>
    </select>
  </label>;
}

/** One project: its sketches, the comparer and flashing on the left, the history on the right. */
function ProjectDetail(props: Shared & { group: ProjectGroup }) {
  const { group, groups, folders, devices, sketchPath, busy, versionsKey, select, setFolder, run, refresh, canChangeSketch, show, showEditor,
    saveOpen, setStatus, currentSource, restore, newSketch, closeSketch, multi } = props;
  const [note, setNote] = useState("");
  const [customName, setCustomName] = useState<string>();
  const versionName = customName ?? nextVersionName(group.versions);
  const paths = group.targets.map(target => target.path);
  const isOpen = (path: string) => path === sketchPath;
  const title = leafName(group.name);
  const parent = parentFolder(group.name);
  const { move, rename } = useMove(props);
  const duplicate = useDuplicate(props);
  const first = group.targets.find(target => isOpen(target.path))?.name ?? group.targets[0]?.name ?? "";
  const [sides, setSides] = useState<[Side, Side]>(() => [
    { project: group.name, sketch: first, version: sortVersions(group.versions.filter(name => /^V\d+$/i.test(name)))[0] ?? "" },
    { project: group.name, sketch: first, version: "" },
  ]);
  const comparer = useRef<HTMLDetailsElement>(null);
  function compare(sketch: string, before: string, after: string) {
    setSides([{ project: group.name, sketch, version: before }, { project: group.name, sketch, version: after }]);
    if (comparer.current) comparer.current.open = true;
    comparer.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function discard(target?: string) {
    const affected = target ? group.targets.filter(entry => entry.name === target).map(entry => entry.path) : paths;
    if (!await canChangeSketch(affected)) return;
    if (!await ask(`${target ? `Sketch «${target}»` : `Projekt «${title}» mit allen Sketches und Versionen`} löschen?\n\nDer Ordner wird in den Papierkorb des Projektordners verschoben (.Papierkorb).`,
      { title: "Löschen", kind: "warning", okLabel: "Löschen", cancelLabel: "Abbrechen" })) return;
    await invoke("discard_project_item", { group: group.name, target: target ?? null });
    await closeSketch(affected);
    if (!target) select("");
    await refresh();
    setStatus(target ? `Sketch «${target}» gelöscht` : `Projekt «${title}» gelöscht`);
  }

  async function saveVersion() {
    await saveOpen(paths);
    await invoke("save_group_version", { group: group.name, version: versionName, note });
    await refresh();
    setNote("");
    setCustomName(undefined);
    setStatus(`Version ${versionName} gesichert`);
  }

  return <>
    <Crumbs item={group.name} open={folder => { setFolder(folder); select(""); }} />
    <Cover group={group} className="project-banner" />
    <header className="page-head library-head">
      <div>
        <h1>{projectIcon(group.icon) && <Icon name={projectIcon(group.icon)!} size={22} />}{title}</h1>
        <p>{count(group.targets.length, "Sketch", "Sketches")} · {count(group.versions.length, "Version", "Versionen")}</p>
      </div>
      <div className="library-actions">
        <button className="icon-btn" title="Projektordner im Explorer zeigen" aria-label="Projektordner im Explorer zeigen"
          onClick={() => run(async () => { await reveal(group.name); })}><Icon name="open" /></button>
        <LookControl group={group} busy={busy} run={run} refresh={refresh} setStatus={setStatus} />
        <RenameControl item={group.name} taken={namesIn(parent, [...groups.map(entry => entry.name), ...folders])} busy={busy}
          rename={name => run(async () => { select(await rename(group.name, name)); })} />
        <button className="icon-btn" disabled={busy} title="Projekt duplizieren" aria-label="Projekt duplizieren"
          onClick={() => run(async () => { await saveOpen(paths); select(await duplicate(group.name)); })}><Icon name="copy" /></button>
        <MoveControl item={group.name} folders={folders} busy={busy} move={destination => run(async () => { select(await move(group.name, destination)); })} />
        <button className="icon-btn" disabled={busy || !group.targets.length} title="Dokumentation als Textdatei erzeugen" aria-label="Dokumentation als Textdatei erzeugen"
          onClick={() => run(() => props.document(group))}><Icon name="newFile" /></button>
        <button className="icon-btn" disabled={busy} title="Projekt löschen" aria-label="Projekt löschen" onClick={() => run(() => discard())}><Icon name="trash" /></button>
        <button className="primary" disabled={busy} onClick={() => newSketch(group.name)}><Icon name="newFile" size={16} />Sketch hinzufügen</button>
      </div>
    </header>
    <div className="project-columns">
      <div className="project-main">
        <section className="card">
          <div className="card-head"><h2>Sketches</h2></div>
          {!group.targets.length && <p className="muted">Dieses Projekt hat noch keinen Sketch.</p>}
          <div className="sketch-grid">
            {group.targets.map(target => {
              return <div className="sketch-card" key={target.path} data-active={isOpen(target.path)}>
                <div className="sketch-card-head">
                  <Icon name="code" size={16} /><strong>{target.name}</strong>
                  {isOpen(target.path) && <span className="chip chip-accent">im Editor</span>}
                  <button className="icon-btn" disabled={busy} title={`Sketch «${target.name}» löschen`} aria-label={`Sketch ${target.name} löschen`}
                    onClick={() => run(() => discard(target.name))}><Icon name="trash" size={15} /></button>
                </div>
                <p className="chip-row">
                  <span className="chip"><Icon name="boards" size={12} />{boards.find(profile => profile.id === target.board)?.name ?? "Kein Board"}</span>
                </p>
                <DevicePicker target={target} {...props} />
                <button disabled={busy} onClick={() => run(async () => {
                  if (isOpen(target.path)) showEditor();
                  else await show(await invoke<Sketch>("open_sketch", { path: target.path }), `${title} · ${target.name} geöffnet`);
                })}>{isOpen(target.path) ? "Zum Editor" : "Öffnen"}</button>
              </div>;
            })}
          </div>
        </section>
        {group.targets.length > 0 && <details className="card fold-card" ref={comparer}>
          <summary><Icon name="chevronDown" size={16} /><h2>Sketches vergleichen</h2></summary>
          <p className="muted">Wähle zwei Stände: denselben Sketch früher und jetzt, zwei Sketches dieses Projekts oder einen aus einem anderen Projekt.</p>
          <Comparer groups={groups} sides={sides} change={setSides} current={currentSource} refresh={versionsKey} />
        </details>}
        {group.targets.length > 0 && <details className="card fold-card">
          <summary><Icon name="chevronDown" size={16} /><h2>Alle Sketches auf einmal kompilieren oder hochladen</h2></summary>
          <MultiFlash key={group.name} targets={group.targets} devices={devices} busy={busy} run={run} {...multi} />
        </details>}
      </div>
      <aside className="card project-side" aria-label="Verlauf">
        <div className="card-head"><h2>Verlauf</h2></div>
        <form className="version-save" onSubmit={event => { event.preventDefault(); run(saveVersion); }}>
          <input className="version-note" aria-label="Titel der Version" maxLength={500} placeholder="Was hast du geändert? (freiwillig)"
            value={note} onChange={event => setNote(event.target.value)} />
          <input className="version-name" aria-label="Name der Version" maxLength={64} title="Name der Version: Buchstaben, Zahlen, Unterstriche"
            value={versionName} onChange={event => setCustomName(event.target.value)} />
          <button type="submit" className="primary" disabled={busy || !group.targets.length || !/^\w{1,64}$/.test(versionName)}>
            <Icon name="tag" size={15} />Version sichern</button>
        </form>
        <Timeline project={group.name} projects={namesIn(parent, [...groups.map(entry => entry.name), ...folders])} targets={group.targets}
          refresh={versionsKey} busy={busy} run={run} compare={compare}
          restore={(version, target) => restore(group.name, version,
            group.targets.filter(entry => !target || entry.name === target).map(entry => entry.path), target)}
          copy={async (version, name) => {
            const destination = joinPath(parent, name);
            await invoke("copy_group_version", { group: group.name, version, destination });
            await refresh();
            select(destination);
            setStatus(`Version ${version} als Projekt «${name}» kopiert`);
          }} />
      </aside>
    </div>
  </>;
}

/** One folder of the library: its folders and projects as cards. */
function FolderView(props: Shared & { root: string }) {
  const { folder, setFolder, folders, groups, select, run, newSketch, busy, root, refresh, setStatus, sketchPath, canChangeSketch, closeSketch, saveOpen } = props;
  const [newFolder, setNewFolder] = useState<string>();
  const { move, rename } = useMove(props);
  const duplicate = useDuplicate(props);
  const [menu, setMenu] = useState<{ item: string; x: number; y: number }>();
  /** Card that is being renamed from the menu. */
  const [renaming, setRenaming] = useState<string>();
  const sketchesIn = (item: string) => groups.filter(group => isInside(group.name, item)).flatMap(group => group.targets.map(target => target.path));

  async function discardItem(item: string, isFolder: boolean) {
    if (isFolder) await invoke("remove_project_folder", { folder: item });
    else {
      const affected = sketchesIn(item);
      if (!await canChangeSketch(affected)) return;
      if (!await ask(`Projekt «${leafName(item)}» mit allen Sketches und Versionen löschen?\n\nDer Ordner wird in den Papierkorb des Projektordners verschoben (.Papierkorb).`,
        { title: "Löschen", kind: "warning", okLabel: "Löschen", cancelLabel: "Abbrechen" })) return;
      await invoke("discard_project_item", { group: item, target: null });
      await closeSketch(affected);
    }
    await refresh();
    setStatus(`${isFolder ? "Ordner" : "Projekt"} «${leafName(item)}» gelöscht`);
  }

  function menuEntries(item: string): MenuEntry[] {
    const isFolder = folders.includes(item);
    const filled = isFolder && [...folders, ...groups.map(group => group.name)].some(other => other !== item && isInside(other, item));
    return [
      { label: "Öffnen", icon: isFolder ? "folder" : "code", act: () => isFolder ? setFolder(item) : select(item) },
      { label: "Umbenennen", icon: "edit", disabled: busy, act: () => setRenaming(item) },
      { label: "Duplizieren", icon: "copy", disabled: busy, act: () => run(async () => {
        await saveOpen(sketchesIn(item));
        await duplicate(item);
      }) },
      { label: "Im Explorer zeigen", icon: "open", act: () => run(async () => { await reveal(item); }) },
      { label: "Löschen", icon: "trash", disabled: busy || filled, title: filled ? "Nur leere Ordner lassen sich löschen" : undefined,
        act: () => run(() => discardItem(item, isFolder)) },
    ];
  }
  const openMenu = (item: string) => (event: MouseEvent) => { event.preventDefault(); setMenu({ item, x: event.clientX, y: event.clientY }); };
  // Cards are dragged onto a folder card or onto a part of the path above.
  const [dragged, setDragged] = useState<string>();
  const [over, setOver] = useState<string>();
  const endDrag = () => { setDragged(undefined); setOver(undefined); };
  const source = (item: string) => ({
    draggable: !busy,
    "data-dragged": dragged === item || undefined,
    onDragStart: (event: DragEvent) => { event.dataTransfer.setData("text/plain", item); event.dataTransfer.effectAllowed = "move"; setDragged(item); },
    onDragEnd: endDrag,
  });
  const target = (destination: string) => {
    const item = dragged;
    if (item === undefined || !canMoveTo(item, destination)) return {};
    return {
      "data-drop": over === destination ? "over" : "ready",
      onDragOver: (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(destination); },
      onDragLeave: () => setOver(current => current === destination ? undefined : current),
      onDrop: (event: DragEvent) => { event.preventDefault(); endDrag(); run(async () => { await move(item, destination); }); },
    };
  };
  const subfolders =folders.filter(entry => parentFolder(entry) === folder);
  const projects = groups.filter(entry => parentFolder(entry.name) === folder);
  const taken = [...subfolders, ...projects.map(entry => entry.name)].map(leafName);
  const folderError = newFolder?.trim() ? projectNameError(newFolder, taken) : undefined;
  const empty = !subfolders.length && !projects.length;
  const inside = (entry: string) => {
    const amount = groups.filter(group => isInside(group.name, entry)).length;
    const nested = folders.filter(other => other !== entry && isInside(other, entry)).length;
    return [count(amount, "Projekt", "Projekte"), ...(nested ? [count(nested, "Ordner", "Ordner")] : [])].join(" · ");
  };

  async function createFolder() {
    const name = newFolder?.trim();
    if (!name || folderError) return;
    await invoke("create_project_folder", { folder: joinPath(folder, name) });
    await refresh();
    setNewFolder(undefined);
    setStatus(`Ordner «${name}» angelegt`);
  }

  return <>
    {folder && <Crumbs item={folder} open={setFolder} target={target} />}
    <header className="page-head library-head">
      <div>
        <h1>{folder ? leafName(folder) : "Projekte"}</h1>
        <p>{folder ? `${count(projects.length, "Projekt", "Projekte")} · ${count(subfolders.length, "Ordner", "Ordner")}`
          : "Ordne deine Projekte in Ordnern, z. B. «ESP-Projekte» und «Arduino-Projekte». Ordner dürfen weitere Ordner enthalten. Jedes Projekt kann mehrere Sketches haben und merkt sich alle gesicherten Versionen."}</p>
      </div>
      <div className="library-actions">
        {folder && <>
          <button className="icon-btn" title="Ordner im Explorer zeigen" aria-label="Ordner im Explorer zeigen"
            onClick={() => run(async () => { await reveal(folder); })}><Icon name="open" /></button>
          <RenameControl item={folder} taken={namesIn(parentFolder(folder), [...groups.map(entry => entry.name), ...folders])} busy={busy}
            rename={name => run(async () => { setFolder(await rename(folder, name)); })} />
          <MoveControl item={folder} folders={folders} busy={busy} move={destination => run(async () => { setFolder(await move(folder, destination)); })} />
          <button className="icon-btn" disabled={busy || !empty} title={empty ? "Leeren Ordner löschen" : "Nur leere Ordner lassen sich löschen"} aria-label="Ordner löschen"
            onClick={() => run(async () => {
              await invoke("remove_project_folder", { folder });
              setFolder(parentFolder(folder));
              await refresh();
              setStatus(`Ordner «${leafName(folder)}» gelöscht`);
            })}><Icon name="trash" /></button>
        </>}
        <button disabled={busy} onClick={() => setNewFolder("")}><Icon name="folderPlus" size={16} />Neuer Ordner</button>
        <button className="primary" disabled={busy} onClick={() => newSketch(undefined, folder)}><Icon name="newFile" size={16} />Neues Projekt</button>
      </div>
    </header>
    {newFolder !== undefined && <form className="move-row folder-new" onSubmit={event => { event.preventDefault(); run(createFolder); }}>
      <Icon name="folder" size={16} />
      <input className="board-search" autoFocus aria-label="Name des neuen Ordners" placeholder="Name des Ordners, z. B. ESP-Projekte" maxLength={64}
        value={newFolder} onChange={event => setNewFolder(event.target.value)} />
      <button type="submit" className="primary" disabled={busy || !newFolder.trim() || !!folderError}>Anlegen</button>
      <button type="button" className="ghost" onClick={() => setNewFolder(undefined)}>Abbrechen</button>
      {folderError && <span className="field-error">{folderError}</span>}
    </form>}
    {renaming !== undefined && <RenameForm key={renaming} item={renaming} taken={taken} busy={busy} close={() => setRenaming(undefined)}
      rename={name => run(async () => { await rename(renaming, name); })} />}
    {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.item)} close={() => setMenu(undefined)} />}
    {empty && <section className="card library-empty">
      <Icon name={folder ? "folder" : "programs"} size={30} />
      <h2>{folder ? "Dieser Ordner ist leer" : "Noch keine Projekte"}</h2>
      <p className="muted">{folder ? "Lege hier ein Projekt oder einen Unterordner an." : "Lege dein erstes Projekt an. Den Speicherort musst du nicht wählen."}</p>
      <button className="primary" disabled={busy} onClick={() => newSketch(undefined, folder)}>{folder ? "Projekt anlegen" : "Erstes Projekt anlegen"}</button>
    </section>}
    <div className="project-grid">
      {subfolders.map(entry => <button key={entry} className="project-card folder-card" {...source(entry)} {...target(entry)} onContextMenu={openMenu(entry)} onClick={() => setFolder(entry)}>
        <strong><Icon name="folder" size={16} />{leafName(entry)}</strong>
        <span className="muted">{inside(entry)}</span>
      </button>)}
      {projects.map(entry => <button key={entry.name} className="project-card" {...source(entry.name)} onContextMenu={openMenu(entry.name)} onClick={() => select(entry.name)}>
        <Cover group={entry} className="project-cover" />
        <strong>{projectIcon(entry.icon) && <Icon name={projectIcon(entry.icon)!} size={16} />}{leafName(entry.name)}</strong>
        <span className="muted">{count(entry.targets.length, "Sketch", "Sketches")} · {count(entry.versions.length, "Version", "Versionen")}</span>
        <span className="chip-row">{entry.targets.map(target => <span className={target.path === sketchPath ? "chip chip-accent" : "chip"} key={target.path}>{target.name}</span>)}</span>
      </button>)}
    </div>
    {root && <p className="library-path">
      <Icon name="open" size={14} /><span title="Hier liegen alle Projekte">{root}{folder && `\\${folder.replaceAll("/", "\\")}`}</span>
      <button className="include-link" onClick={() => run(async () => { await reveal(folder); })}>Im Explorer zeigen</button>
    </p>}
  </>;
}

/** The project library: folders and projects as cards, or one project with its sketches and history. */
export function ProgramsPage(props: Shared & { hidden: boolean; selected: string; root: string }) {
  const { hidden, selected, groups, folders, folder, setFolder } = props;
  const group = groups.find(entry => entry.name === selected);
  // Going back from a project lands in the folder it sits in.
  useEffect(() => { if (group) setFolder(parentFolder(group.name)); }, [group?.name]);
  const here = folder && folders.includes(folder) ? folder : "";
  return <div className="page library-page" hidden={hidden}>
    {group ? <ProjectDetail key={group.name} {...props} group={group} /> : <FolderView key={here} {...props} folder={here} />}
  </div>;
}
