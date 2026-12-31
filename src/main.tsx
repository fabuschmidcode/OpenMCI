// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "./dialogs";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { createRoot } from "react-dom/client";
import boards from "./boards.json";
import { DeviceInventory, loadDevices, storeDevices, type Device, type EspIdentity, type SerialPort } from "./devices";
import { CodeEditor, forgetEditorStates, type EditorActions } from "./editor";
import { addTab, afterClosing, fileName, isDirty, mainOf, resume, settingsDirty as hasDirtySettings, textDirty, type Doc } from "./tabs";
import type { TestPin } from "./live";
import type { Bus } from "./live-bus";
import { isNativeUsb, useUsbMonitor } from "./usb-monitor";
import { matchDevice, portPairs, serialOnChip, usbKey } from "./usb-discovery";
import { usePorts, usePortWatch } from "./ports";
import { checkTargetPort, deviceCaption, uploadWarning } from "./device-target";
import { backupName, leafName, nextVersionName } from "./library";
import { useIncludeInstaller, type IncludeFinding } from "./include-installer";
import { PinDesigner, pinCode, type Pins } from "./pins";
import { layoutFor, modes } from "./board-pins";
import { boardNames, foundAssignment, scanPins } from "./pin-scan";
import { ConfirmHost } from "./ui/ConfirmHost";
import { applyPinDesign, hasPinDesign } from "./pin-code";
import { AboutDialog } from "./ui/AboutDialog";
import { parseDiagnostics } from "./diagnostics";
import { idfBuildBlocker, type IdfInstall } from "./idf";
import { IdfPanel } from "./idf-panel";
import { useTheme } from "./theme";
import { setupNeeded, toolBlocker, type ToolStatus } from "./tool-setup";
import { BoardsPage } from "./pages/BoardsPage";
import { ProgramsPage } from "./pages/ProgramsPage";
import { WelcomePage } from "./pages/WelcomePage";
import type { BuildInfo } from "./pages/BuildsPage";
import { registerBoards, type LoadedExtension } from "./extensions";
import { builtInTemplates } from "./templates";
import { setLanguage, language, t } from "./i18n";
import { showEnglish, watch } from "./translate";
import { startLayout, type WindowLayout } from "./layouts";
import { ConfigPage } from "./pages/ConfigPage";
import { generate, peersOf } from "./generated";
import { chipOf, hasTasks, newTask, readGenerator, taskStubs, type Generator, type Task, type TaskKind } from "./generator";
import { addTask, blockFile, blockStub, removeTask, renameInCode, renameTask, rtosStart } from "./rtos";
import { RtosView, rtosTabs, type Block, type BlockFocus, type RtosTab } from "./pages/RtosView";
import { FoundView } from "./pages/FoundView";
import { isScanned, scanRtos, type SourceText } from "./rtos-scan";
import { freeName } from "./ui/TaskFields";
import { applyHooks } from "./hooks";
import { NewSketchDialog, type NewSketchRequest } from "./pages/NewSketchDialog";
import { SaveDialog } from "./pages/SaveDialog";
import { buildOutput, defaultSettings, pinsFor, sketchFilters, withPins, type BuildResult, type ProjectGroup, type NamedLayout, type ProjectSettings, type Sketch } from "./project";
import { ActivityBar, type View } from "./ui/ActivityBar";
import { BottomPanel, type PanelTab } from "./ui/BottomPanel";
import { PopOut } from "./ui/PopOut";
import { SimulatorPanel } from "./ui/SimulatorPanel";
import { simulatorBlocker, useSimulator } from "./simulator";
import { useCodeHelp } from "./code-help";
import { useClaude } from "./claude";
import { applyEdits, type EditorHelp } from "./editor-help";
import { fileKey, offsetAt } from "./lsp";
import { ConnectionPanel } from "./ui/ConnectionPanel";
import { FilesPanel, type SourceFile } from "./ui/FilesPanel";
import { withKeys } from "./shortcuts";
import { SearchPanel } from "./ui/SearchPanel";
import { StatusBar, type EspState } from "./ui/StatusBar";
import { Toolbar } from "./ui/Toolbar";
import { Icon } from "./ui/icons";
import "./style.css";

type LiveRun = { port: SerialPort; board: string; buildId: string | null };
// Views that are opened rarely load on first use.
const LivePins = lazy(() => import("./live").then(module => ({ default: module.LivePins })));
const LabelDialog = lazy(() => import("./label-view").then(module => ({ default: module.LabelDialog })));
const LibraryManager = lazy(() => import("./library-manager").then(module => ({ default: module.LibraryManager })));
const BuildsPage = lazy(() => import("./pages/BuildsPage").then(module => ({ default: module.BuildsPage })));
const GitPage = lazy(() => import("./pages/GitPage").then(module => ({ default: module.GitPage })));
const PlotterPanel = lazy(() => import("./ui/PlotterPanel").then(module => ({ default: module.PlotterPanel })));
const ExtensionsPage = lazy(() => import("./pages/ExtensionsPage").then(module => ({ default: module.ExtensionsPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then(module => ({ default: module.SettingsPage })));
const SetupPage = lazy(() => import("./pages/SetupPage"));
const pinProfilesKey = "core-studio.pin-profiles.v1";
const panelHeightKey = "core-studio.panel-height.v1";
const noBoard = { id: "", name: "Kein Board gewählt", fqbn: "", profile: false };
const filters = sketchFilters;
const openFilters = [{ name: "Arduino-Sketch oder ESP-IDF-Quelltext", extensions: ["ino", "c", "cpp"] }, ...filters, { name: "ESP-IDF-Quelltext", extensions: ["c", "cpp"] }];

function Studio({ installed }: { installed: LoadedExtension[] }) {
  const [extensions, setExtensions] = useState(installed);
  const [, setShownLanguage] = useState(language());
  const [firstLayout] = useState(() => startLayout(localStorage));
  const [sketch, setSketch] = useState<Sketch>();
  const [source, setSource] = useState("");
  /** Open files in tab order; `parked` holds the ones that are not shown, with their unsaved work. */
  const [tabs, setTabs] = useState<string[]>([]);
  const [parked, setParked] = useState<Record<string, Doc>>({});
  /** Second file shown beside the active one. */
  const [splitPath, setSplitPath] = useState("");
  const splitEditor = useRef<EditorActions>(null);
  const [sketchFiles, setSketchFiles] = useState<SourceFile[]>([]);
  const [editorSession, setEditorSession] = useState(0);
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState("");
  const [status, setStatus] = useState("Kein Projekt geöffnet");
  const [log, setLog] = useState("");
  const [view, setView] = useState<View>("editor");
  const [sidebarOpen, setSidebarOpen] = useState(() => firstLayout?.sidebarOpen ?? window.innerWidth >= 1100);
  const { theme, toggle: toggleTheme } = useTheme();
  const [panelOpen, setPanelOpen] = useState(firstLayout?.panelOpen ?? true);
  const [panelTab, setPanelTab] = useState<PanelTab>(firstLayout?.panelTab ?? "output");
  const [panelHeight, setPanelHeight] = useState(() => firstLayout?.panelHeight ?? (Number(localStorage.getItem(panelHeightKey)) || 200));
  useEffect(() => { localStorage.setItem(panelHeightKey, String(panelHeight)); }, [panelHeight]);
  /** The lower panel has a window of its own, for example on a second screen. */
  const [panelApart, setPanelApart] = useState(false);
  function showPanel(tab: PanelTab) {
    setPanelTab(tab);
    setPanelOpen(true);
  }
  const monitorOpen = panelOpen && panelTab === "serial";
  const [libraryContext, setLibraryContext] = useState<IncludeFinding>();
  const [liveRun, setLiveRun] = useState<LiveRun>();
  const [exitView, setExitView] = useState<View>();
  const recoveryDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = recoveryDialog.current;
    if (exitView && dialog && !dialog.open) dialog.showModal();
  }, [exitView]);
  const [projectGroups, setProjectGroups] = useState<ProjectGroup[]>([]);
  const [libraryFolder, setLibraryFolder] = useState("");
  const [libraryProject, setLibraryProject] = useState("");
  /** Folders that group projects, and the one the library page shows ("" is the top level). */
  const [projectFolders, setProjectFolders] = useState<string[]>([]);
  const [browseFolder, setBrowseFolder] = useState("");
  /** Open dialog for a new sketch; `project` is where it goes, none means a new project in `folder`. */
  const [newDialog, setNewDialog] = useState<{ project?: string; folder: string }>();
  const [saveDialog, setSaveDialog] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toolStatus, setToolStatus] = useState<ToolStatus>();
  async function refreshTools() {
    setToolStatus(await invoke<ToolStatus>("tool_status"));
  }
  useEffect(() => {
    void refreshTools().catch(() => undefined);
    void invoke<ProjectGroup[]>("list_project_groups").then(setProjectGroups, () => undefined);
    void invoke<string[]>("list_project_folders").then(setProjectFolders, () => undefined);
    void invoke<string>("library_folder").then(setLibraryFolder, () => undefined);
  }, []);
  const [standalone, setStandalone] = useState(false);
  const [profileBoard, setProfileBoard] = useState("xiao-esp32s3");
  const [profilePins, setProfilePins] = useState<Pins>({});
  const [profileName, setProfileName] = useState("");
  const [pinProfiles, setPinProfiles] = useState<NamedLayout[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(pinProfilesKey) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [versionsKey, setVersionsKey] = useState(0);
  const [liveBoard, setLiveBoard] = useState<string>();
  const [testStatus, setTestStatus] = useState("");
  const [settings, setSettings] = useState(defaultSettings);
  const [layoutName, setLayoutName] = useState("");
  const [layoutChoice, setLayoutChoice] = useState("");
  const [originalSettings, setOriginalSettings] = useState(defaultSettings);
  const board = boards.find(profile => profile.id === settings.board) ?? noBoard;
  const isIdf = sketch?.framework === "esp-idf";
  const mainPath = sketch && mainOf(sketch);
  const generator = readGenerator(settings.generator);
  const [rtosTab, setRtosTab] = useState<RtosTab>("blocks");
  const [blockFocus, setBlockFocus] = useState<BlockFocus>();
  // FreeRTOS written by hand: the same view reads tasks and their connections from the code.
  const [otherSources, setOtherSources] = useState<{ main?: string; files: SourceText[] }>({ files: [] });
  const [asText, setAsText] = useState<string[]>([]);
  const sources = useMemo((): SourceText[] => {
    if (!sketch) return [];
    const rest = otherSources.main === mainPath ? otherSources.files.filter(file => file.path !== sketch.path) : [];
    return [{ path: sketch.path, text: source }, ...rest.map(file => ({ path: file.path, text: parked[file.path]?.source ?? file.text }))]
      .sort((a, b) => sketchFiles.findIndex(file => file.path === a.path) - sketchFiles.findIndex(file => file.path === b.path));
  }, [sketch?.path, mainPath, source, otherSources, parked, sketchFiles]);
  const found = useMemo(() => scanRtos(sources, !isIdf), [sources, isIdf]);
  // Pins the code uses, for sketches whose pins nobody has entered in the Pin-Designer.
  const pinsRead = useMemo(() => isIdf ? [] : scanPins(sources, boardNames(board.id, layoutFor(board.id))), [sources, isIdf, board.id]);
  const pinsFromCode = useMemo(() => foundAssignment(pinsRead, layoutFor(board.id)), [pinsRead, board.id]);
  // Half-written code must not close the view while someone types in it.
  const foundIn = useRef<string>(undefined);
  if (found.tasks.length) foundIn.current = mainPath;
  else if (foundIn.current !== mainPath || rtosTab === "text" || asText.includes(mainPath ?? "")) foundIn.current = undefined;
  const hasFound = !!sketch && foundIn.current === mainPath && !(generator.rtos && generator.tasks.length);
  const foundMode = hasFound && !asText.includes(mainPath!);
  const inFound = foundMode && rtosTab !== "text";
  const rtosMode = !!sketch && !isIdf && generator.rtos && !foundMode;
  const inBlocks = rtosMode && rtosTab !== "text";
  const rtosReason = board.id && !hasTasks(board.fqbn) ? "FreeRTOS gibt es nur auf ESP32-Boards" : undefined;
  /** Path of a task's block; it lies next to the main sketch. */
  const blockPath = (task: string) => mainPath!.replace(/[^\\/]*$/, "") + blockFile(task);
  const blockPaths = rtosMode ? generator.tasks.map(task => blockPath(task.name)).filter(path => sketchFiles.some(file => file.path === path)) : [];
  /** Pins, includes and generated code live in the main sketch, not in further files. */
  const isMain = !!sketch && (isIdf || sketch.path === mainPath);
  const activeDoc: Doc | undefined = sketch && { sketch, source, settings, originalSettings };
  async function refreshFiles(path = sketch?.path) {
    setSketchFiles(path ? await invoke<SourceFile[]>("list_sketch_files", { path }).then(files => files ?? [], () => []) : []);
  }
  useEffect(() => { void refreshFiles(); }, [sketch?.path]);
  useEffect(() => {
    let wanted = true;
    const paths = sketchFiles.map(file => file.path).filter(isScanned);
    void Promise.all(paths.map(path => invoke<Sketch>("open_sketch", { path }).then(file => ({ path, text: file.source }), () => undefined))).then(files => {
      if (wanted) setOtherSources({ main: mainPath, files: files.filter(file => file !== undefined) });
    });
    return () => { wanted = false; };
  }, [sketchFiles, mainPath, editorSession]);
  const [idfInstalls, setIdfInstalls] = useState<IdfInstall[]>();
  useEffect(() => {
    if (!isIdf) return;
    setIdfInstalls(undefined);
    void invoke<IdfInstall[]>("idf_installations").then(setIdfInstalls, () => setIdfInstalls([]));
  }, [isIdf, editorSession]);
  // Arduino library resolution does not apply to ESP-IDF components.
  const includeInstaller = useIncludeInstaller(isIdf || !isMain ? undefined : sketch?.path, editorSession, board.id,
    [source, ...blockPaths.flatMap(path => parked[path]?.source ?? [])].join("\n"), busy);
  const codeHelp = useCodeHelp({
    path: mainPath, board: isIdf ? undefined : board.id, saved: (sketch?.path === mainPath ? sketch?.source : mainPath && parked[mainPath]?.sketch.source) ?? "",
    ready: isIdf || !!board.id && !toolBlocker(toolStatus, board.fqbn),
  });
  const hasLayout = !!layoutFor(board.id);
  const pinAssignments = pinsFor(settings, board.id);
  /** What the pins are called and do: the assignment, then what the code says. */
  const pinsKnown = useMemo(() => ({ ...pinsFromCode, ...pinAssignments }), [pinsFromCode, pinAssignments]);
  const pinsNew = Object.keys(pinsFromCode).filter(gpio => !pinAssignments[Number(gpio)]);
  const usbPorts = usePorts();
  const { ports, portAddress, setPortAddress, assigned, newUsbPorts } = usbPorts;
  const [inventory, setInventory] = useState<{ devices: Device[]; error?: string; loaded: boolean }>({ devices: [], loaded: false });
  useEffect(() => {
    loadDevices()
      .then(devices => setInventory({ devices, loaded: true }))
      .catch(error => setInventory({ devices: [], error: String(error), loaded: false }));
  }, []);
  const { devices } = inventory;
  const [labelDevice, setLabelDevice] = useState<Device>();
  /** "Project · Target" of every target this device is bound to, for the label. */
  function deviceRole(device: Device) {
    return projectGroups.flatMap(group => group.targets.filter(target => target.device === device.uid)
      .map(target => `${leafName(group.name)} · ${target.name}`)).join(", ");
  }
  const port = ports.find(candidate => candidate.address === portAddress);
  const usb = useUsbMonitor(port);
  const simulator = useSimulator();
  useEffect(() => {
    if (view !== "live" && usb.connected && usb.armed) void usb.controlOutput({ action: "release" }).catch(() => undefined);
  }, [view, usb.armed]);
  function deviceAt(entry: SerialPort) {
    return devices.find(device => device.uid === assigned[entry.address]) ?? matchDevice(entry, ports, devices);
  }
  const targetDevice = port ? deviceAt(port) : undefined;
  const pairs = portPairs(ports, entry => deviceAt(entry)?.uid, !settings.idfChip && serialOnChip(board.fqbn, settings.boardOptions?.[board.id]));
  const flashPair = pairs.find(pair => pair.flash === port);
  const assignedDevice = devices.find(device => device.uid === settings.device);
  const portCheck = checkTargetPort(settings.device, portAddress, ports.map(entry => entry.address),
    address => { const entry = ports.find(candidate => candidate.address === address); return entry ? deviceAt(entry)?.uid : undefined; });
  const portKey = ports.map(entry => entry.address).join("|");
  // Follow the assigned ESP when ports change or another sketch opens; a manual choice stays until then.
  // Opening a sketch is itself an operation, so the switch waits until nothing runs any more.
  const followDevice = useRef(false);
  useEffect(() => { followDevice.current = true; }, [portKey, settings.device, sketch?.path]);
  useEffect(() => {
    if (!followDevice.current || busy || usb.active) return;
    followDevice.current = false;
    if (portCheck.state === "switch") setPortAddress(portCheck.address);
  }, [portKey, settings.device, sketch?.path, busy, usb.active]);
  const unregisteredUsbPorts = newUsbPorts.filter(address =>
    ports.some(entry => entry.address === address && !deviceAt(entry)));
  const testBoards = boards.filter(entry => layoutFor(entry.id));
  const projectTestBoard = testBoards.find(entry => entry.id === board.id)?.id;
  const testBoard = projectTestBoard ?? liveBoard
    ?? testBoards.find(entry => entry.id === targetDevice?.board)?.id ?? testBoards[0].id;
  const boardMismatch = targetDevice && targetDevice.board !== board.id;
  const editor = useRef<EditorActions>(null);
  /** What the last build or upload reported, for Claude Code. */
  const lastBuild = useRef<{ success: boolean; output: string }>(undefined);
  const pending = useRef(false);
  const dirty = sketch !== undefined && sketch.source !== source;
  const settingsDirty = JSON.stringify(settings) !== JSON.stringify(originalSettings);
  const name = mainPath && fileName(mainPath);
  const unsaved = useRef(false);
  unsaved.current = [activeDoc, ...Object.values(parked)].some(doc => doc && isDirty(doc));
  useEffect(() => {
    const listening = getCurrentWindow().onCloseRequested(async event => {
      if (unsaved.current && !await ask("Es gibt ungespeicherte Änderungen. OpenMCI trotzdem schliessen?",
        { title: "Ungespeicherte Änderungen", kind: "warning", okLabel: "Verwerfen und schliessen", cancelLabel: "Zurück" })) event.preventDefault();
    });
    return () => { void listening.then(stop => stop(), () => undefined); };
  }, []);
  // `OpenMCI.exe "<folder or sketch>"` opens that path, also when OpenMCI already runs.
  const openStartPath = useRef<() => void>(undefined);
  openStartPath.current = () => {
    // Waits for a running job or live test; the path stays with the backend until then.
    if (pending.current || liveRun) return void setTimeout(() => openStartPath.current?.(), 1000);
    void run(async () => {
      try {
        const path = await invoke<string | null>("take_start_path");
        if (path) await showSketch(await invoke<Sketch>("open_sketch", { path }), `${fileName(path)} geöffnet`);
      } catch (error) {
        setLog(`Öffnen beim Start fehlgeschlagen: ${String(error)}`);
        setStatus(`Öffnen fehlgeschlagen: ${String(error)}`);
      }
    });
  };
  useEffect(() => {
    openStartPath.current?.();
    const listening = listen("start-path", () => openStartPath.current?.());
    return () => { void listening.then(stop => stop(), () => undefined); };
  }, []);
  /** Project of the library the open sketch belongs to. */
  const openGroup = projectGroups.find(group => group.targets.some(target => target.path === mainPath));
  const openProject = openGroup?.name;
  useEffect(() => { if (openProject) setLibraryProject(openProject); }, [openProject]);
  const askNew = (project?: string, folder = browseFolder) => setNewDialog({ project, folder });
  const sourcePaths = sketch ? [sketch.path, ...sketchFiles.map(file => file.path)] : undefined;
  const diagnostics = parseDiagnostics(log, sourcePaths);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setStatus("Vorgang fehlgeschlagen");
      setLog(String(error));
    } finally {
      setBuilding("");
      pending.current = false;
      setBusy(false);
    }
  }

  /** Opens a sketch or ESP-IDF source from anywhere on this PC, outside the project library. */
  async function openFile() {
    const path = await open({ title: "Arduino-Sketch oder Datei eines ESP-IDF-Projekts öffnen", filters: openFilters });
    if (typeof path !== "string") return;
    await showSketch(await invoke<Sketch>("open_sketch", { path }), "Datei geöffnet");
  }

  /** Creates or imports a sketch in the library. Errors go back to the dialog that asked. */
  async function createInLibrary(request: NewSketchRequest) {
    if (pending.current) throw new Error("Warte, bis der laufende Vorgang abgeschlossen ist.");
    const source = request.importFile ? await open({ title: "Arduino-Sketch in das Projekt kopieren", filters }) : null;
    if (request.importFile && typeof source !== "string") return;
    pending.current = true;
    setBusy(true);
    try {
      let next = await invoke<Sketch>("add_project_target", { group: request.project, target: request.sketch, source, create: request.create });
      const start: { source?: string; generator?: unknown; blocks?: Record<string, string> } | undefined = !request.rtos ? request.template
        : request.importFile ? { generator: { rtos: true } } : rtosStart();
      if (start?.source !== undefined) {
        await invoke("save_sketch", { path: next.path, source: start.source, original: next.source });
        next = { ...next, source: start.source };
      }
      for (const [file, text] of Object.entries(start?.blocks ?? {})) await writeBlock(next.path, file, text);
      if (start?.generator) {
        const original = await invoke<ProjectSettings>("project_settings", { path: next.path });
        await invoke("save_project_settings", { path: next.path, settings: { ...original, generator: start.generator }, original });
      }
      await refreshPrograms();
      setLibraryProject(request.project);
      setNewDialog(undefined);
      await showSketch(next, `${leafName(request.project)} · ${request.sketch} ${request.importFile ? "importiert" : "angelegt"}`);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /** Closes all files of these sketches without asking. */
  function closeSketch(mains: string[]) {
    const docs = [activeDoc, ...Object.values(parked)];
    return dropTabs(docs.flatMap(doc => doc && mains.includes(mainOf(doc.sketch)) ? [doc.sketch.path] : []));
  }

  async function dropTabs(closed: string[]) {
    if (!closed.length) return;
    const next = afterClosing(tabs, sketch?.path, closed);
    const kept = Object.fromEntries(Object.entries(parked).filter(([path]) => !closed.includes(path)));
    setTabs(order => order.filter(path => !closed.includes(path)));
    setParked(kept);
    forgetEditorStates(closed);
    if (!sketch || !closed.includes(sketch.path)) return;
    setSketch(undefined);
    setSource("");
    setSettings(defaultSettings);
    setOriginalSettings(defaultSettings);
    setLog("");
    if (!next) return;
    try {
      await display(await invoke<Sketch>("open_sketch", { path: next }), undefined, kept);
    } catch {
      // The neighbour was removed as well, e.g. together with its project.
      setTabs(order => order.filter(path => path !== next));
    }
  }

  async function closeTab(path: string) {
    // The blocks have no tab of their own while they are shown together.
    const closing = inBlocks && path === mainPath ? [path, ...blockPaths] : [path];
    const lost = closing.some(entry => { const doc = entry === sketch?.path ? activeDoc : parked[entry]; return doc && isDirty(doc); });
    if (lost && !await ask(`«${fileName(path)}» hat ungespeicherte Änderungen. Verwerfen?`,
      { title: "Datei schliessen", kind: "warning", okLabel: "Verwerfen", cancelLabel: "Abbrechen" })) return;
    await dropTabs(closing);
  }

  async function openTab(path: string, row?: number, column = 1) {
    if (inBlocks && isMain && (path === mainPath || blockPaths.includes(path))) {
      setView("editor");
      setRtosTab("blocks");
      setBlockFocus({ path, row, column, id: Date.now() });
      return;
    }
    if (inFound && row) setRtosTab("text");
    if (inBlocks && path !== mainPath && sourcePaths?.includes(path)) setRtosTab("text");
    if (path !== sketch?.path) await showSketch(await invoke<Sketch>("open_sketch", { path }), `${fileName(path)} geöffnet`);
    else setView("editor");
    // The editor of another file is mounted first.
    if (row) setTimeout(() => editor.current?.jump(row, column), 80);
  }

  async function createIdfProject() {
    const path = await save({ title: "Speicherort und Name des neuen ESP-IDF-Projektordners", defaultPath: "hallo_idf" });
    if (typeof path !== "string") return;
    await showSketch(await invoke<Sketch>("create_idf_project", { location: path }), "ESP-IDF-Projekt angelegt");
  }

  /** Asks before unsaved work in one of these sketches is lost. */
  function canChangeSketch(mains: string[]) {
    const lost = [activeDoc, ...Object.values(parked)].some(doc => doc && mains.includes(mainOf(doc.sketch)) && isDirty(doc));
    return lost ? ask("Ungespeicherte Änderungen verwerfen?", "OpenMCI") : Promise.resolve(true);
  }

  /** Shows a file; the one shown so far stays open in its tab. `fresh` drops unsaved work on it. */
  async function showSketch(next: Sketch, message: string, fresh = false) {
    if (fresh || next.path !== sketch?.path) await display(next, activeDoc, fresh ? {} : parked);
    setView("editor");
    setStatus(message);
  }

  async function display(next: Sketch, leaving: Doc | undefined, kept: Record<string, Doc>) {
    const onDisk = await invoke<ProjectSettings>("project_settings", { path: next.path });
    const doc = resume(kept[next.path], next, onDisk);
    const left = leaving && leaving.sketch.path !== next.path ? leaving : undefined;
    // Files of one sketch share its settings, so unsaved ones move along.
    const shared = left && mainOf(left.sketch) === mainOf(next) ? left : undefined;
    const shown = shared?.settings ?? doc.settings;
    setParked(({ [next.path]: _shown, ...rest }) => left
      ? { ...rest, [left.sketch.path]: shared ? { ...left, settings: left.originalSettings } : left } : rest);
    setTabs(order => addTab(order, next.path));
    setSplitPath(current => current === next.path ? left?.sketch.path ?? "" : current);
    setSketch(doc.sketch);
    setSource(doc.source);
    setEditorSession(value => value + 1);
    setSettings(shown);
    setOriginalSettings(shared?.originalSettings ?? doc.originalSettings);
    if (shared) return;
    setRtosTab("blocks");
    setBlockFocus(undefined);
    setLayoutName(shown.activeLayout);
    setLayoutChoice(shown.activeLayout);
    setLiveBoard(undefined);
    setTestStatus("");
    setLog("");
  }

  async function refreshPrograms() {
    setProjectGroups(await invoke<ProjectGroup[]>("list_project_groups"));
    setProjectFolders(await invoke<string[]>("list_project_folders"));
    setVersionsKey(value => value + 1);
  }

  /** Text of a sketch for comparing with a version: the editor content if it is open. */
  async function currentSource(path: string) {
    if (path === sketch?.path) return source;
    if (parked[path]) return parked[path].source;
    return (await invoke<Sketch>("open_sketch", { path })).source;
  }

  async function restoreVersion(owner: string, version: string, paths: string[], target?: string) {
    if ([activeDoc, ...Object.values(parked)].some(doc => doc && paths.includes(mainOf(doc.sketch)) && isDirty(doc)) && !await ask(
      "Der geöffnete Sketch hat ungespeicherte Änderungen. Sie gehen beim Zurückgehen verloren. Fortfahren?",
      { title: "Ungespeicherte Änderungen", kind: "warning" })) return;
    const what = target ? `Sketch «${target}» von «${leafName(owner)}»` : `Alle Sketches von «${leafName(owner)}»`;
    if (!await ask(`${what} auf Version «${version}» zurücksetzen?\n\nDer aktuelle Stand wird vorher automatisch als Version gesichert.`,
      { title: "Version wiederherstellen", kind: "warning", okLabel: "Zurückgehen", cancelLabel: "Abbrechen" })) return;
    const backup = backupName();
    await invoke("restore_group_version", { group: owner, version, target: target ?? null, backup });
    await refreshPrograms();
    await reloadOpen(paths, "editor");
    setStatus(`Version ${version} wiederhergestellt · vorheriger Stand gesichert als ${backup}`);
  }

  /** Reads open files of these sketches again after they were changed on disk; unsaved work is dropped. */
  async function reloadOpen(paths: string[], nextView: View) {
    const docs = [activeDoc, ...Object.values(parked)].filter(doc => doc && paths.includes(mainOf(doc.sketch)));
    const shown = mainPath && paths.includes(mainPath) ? mainPath : undefined;
    const stale = docs.flatMap(doc => doc && doc.sketch.path !== shown ? [doc.sketch.path] : []);
    setTabs(order => order.filter(path => !stale.includes(path)));
    setParked(current => Object.fromEntries(Object.entries(current).filter(([path]) => !stale.includes(path))));
    forgetEditorStates(stale);
    if (shown && sketch) {
      if (shown !== sketch.path) forgetEditorStates([sketch.path]);
      const next = await invoke<Sketch>("open_sketch", { path: shown }).catch(() => undefined);
      setSketch(undefined);
      // The main file may be missing in the other state.
      if (next) await display(next, undefined, {});
      else setTabs(order => order.filter(path => path !== shown));
      setView(nextView);
    }
  }

  const projectFolder = (project: string) => `${libraryFolder}\\${project.replaceAll("/", "\\")}`;

  async function documentProject(group: ProjectGroup) {
    const builds = await invoke<BuildInfo[]>("list_builds").catch(() => [] as BuildInfo[]);
    const sketches = await Promise.all(group.targets.map(async target => {
      const saved = await invoke<ProjectSettings>("project_settings", { path: target.path });
      const build = builds?.find(entry => entry.sketch.toLowerCase() === target.path.toLowerCase());
      return { name: target.name, settings: saved, device: devices.find(device => device.uid === saved.device),
        board: boards.find(entry => entry.id === saved.board)?.name ?? "Kein Board gewählt",
        build: build && { date: new Date(build.built_at * 1000), profile: build.profile, platform: build.platform_version ?? "" } };
    }));
    const { projectDoc } = await import("./projectdoc");
    const text = projectDoc(leafName(group.name), sketches, Object.fromEntries(devices.map(device => [device.uid, device.name])));
    const path = await invoke<string>("update_project_doc", { folder: projectFolder(group.name), text });
    setStatus(`Dokumentation gespeichert: ${path}`);
  }

  async function flashBuild(build: BuildInfo, what: string) {
    if (!port) return;
    const base = (fqbn: string) => fqbn.split(":").slice(0, 3).join(":");
    const found = boards.find(entry => entry.id === targetDevice?.board);
    const different = found && !build.fqbn.startsWith("esp-idf:") && base(found.fqbn) !== base(build.fqbn);
    if (!await confirmUpload(`${different ? `Achtung, dieser Build ist nicht für «${found.name}» gedacht.\n\n` : ""}Früheren Build von «${what}» hochladen`, port)) return;
    await runBuild(true, "Früherer Build wird hochgeladen", () => invoke<BuildResult>("flash_archived_build", { id: build.id, port }));
  }

  async function savePinProfile() {
    const name = profileName.trim();
    if (!name) return;
    const validation = pinCode(profilePins, profileBoard);
    if (validation.error) throw new Error(validation.error);
    const existing = pinProfiles.find(profile => profile.name.toLowerCase() === name.toLowerCase());
    if (existing && !await ask(`Pinprofil «${existing.name}» ersetzen?`, "Pinprofil speichern")) return;
    const next = [...pinProfiles.filter(profile => profile !== existing), { name, board: profileBoard, pins: profilePins }];
    localStorage.setItem(pinProfilesKey, JSON.stringify(next));
    setPinProfiles(next);
    setStatus("Pinprofil gespeichert");
  }

  function pinSource(text: string) {
    const code = pinCode(hasLayout ? pinAssignments : {}, board.id);
    if (code.error) throw new Error(code.error);
    return applyPinDesign(text, code.text);
  }

  /** Puts changed text into the active editor. */
  function showSource(next: string) {
    if (next === source) return;
    setSource(next);
    editor.current?.replace(next);
  }

  const generateFrom = (from: Generator) => generate(from, { board: board.id, fqbn: board.fqbn, pins: hasLayout ? pinAssignments : {} }, peersOf(from, devices));

  /** Writes the files of the configuration and returns the main sketch with their hook lines. */
  async function writeGenerated(text: string, using: ProjectSettings): Promise<{ text: string; problem?: string }> {
    if (!using.generator || !board.id || !mainPath) return { text };
    const result = generateFrom(readGenerator(using.generator));
    if (result.errors.length) return { text, problem: result.errors[0] };
    let next: string;
    try {
      next = applyHooks(text, result.hooks);
    } catch (error) {
      return { text, problem: error instanceof Error ? error.message : String(error) };
    }
    for (const [file, content] of Object.entries(result.files)) await invoke("write_generated_file", { path: mainPath, name: file, content });
    return { text: next };
  }

  /** Text of every file of the open sketch, unsaved changes included. */
  async function readSources() {
    const paths = sketchFiles.length ? sketchFiles.map(file => file.path) : sketch ? [sketch.path] : [];
    return Promise.all(paths.map(async path => ({ path, text: await currentSource(path) })));
  }

  async function persistSettings(next: ProjectSettings) {
    if (!sketch) return;
    await invoke("save_project_settings", { path: sketch.path, settings: next, original: originalSettings });
    setSettings(next);
    setOriginalSettings(next);
  }

  /** Binds a sketch to an ESP. Other unsaved settings of an open sketch stay unsaved. */
  async function assignSketch(path: string, uid?: string) {
    const bind = ({ device: _old, ...rest }: ProjectSettings): ProjectSettings => uid ? { ...rest, device: uid } : rest;
    const open = path === mainPath;
    const original = open ? originalSettings : await invoke<ProjectSettings>("project_settings", { path });
    await invoke("save_project_settings", { path, settings: bind(original), original });
    if (open) {
      setSettings(bind);
      setOriginalSettings(bind);
    }
    setParked(current => Object.fromEntries(Object.entries(current).map(([file, doc]) => [file, mainOf(doc.sketch) === path
      ? { ...doc, settings: bind(doc.settings), originalSettings: bind(doc.originalSettings) } : doc])));
    await refreshPrograms();
    setStatus(uid ? "ESP dem Sketch zugeordnet" : "ESP-Zuordnung entfernt");
  }

  async function saveNamedLayout() {
    const name = layoutName.trim();
    if (!name || !hasLayout) return;
    const existing = settings.layouts.find(layout => layout.name.toLowerCase() === name.toLowerCase());
    if (existing && !await ask(`«${existing.name}» durch die aktuelle Pinbelegung ersetzen?`, { title: "Layout aktualisieren", kind: "warning" })) return;
    const layout = { name, board: board.id, pins: pinAssignments };
    const layouts = existing ? settings.layouts.map(entry => entry === existing ? layout : entry) : [...settings.layouts, layout];
    await persistSettings({ ...settings, layouts, activeLayout: name });
    setLayoutName(name);
    setLayoutChoice(name);
  }

  async function loadNamedLayout() {
    const layout = settings.layouts.find(entry => entry.name === layoutChoice);
    if (!layout) return;
    if (settingsDirty && !await ask("Ungespeicherte Änderungen an der Pinbelegung verwerfen?", "Layout laden")) return;
    const next = withPins({ ...originalSettings, board: layout.board, activeLayout: layout.name }, layout.board, layout.pins);
    await persistSettings(next);
    setLayoutName(layout.name);
    setLiveBoard(undefined);
  }

  /** `next` and `text` replace the settings and the text of the editor. */
  async function saveCurrent(next = settings, text = source) {
    if (!sketch) return;
    let nextSource = !isIdf && isMain && board.id && hasPinDesign(text) ? pinSource(text) : text;
    let problem: string | undefined;
    if (!isIdf && isMain) ({ text: nextSource, problem } = await writeGenerated(nextSource, next));
    showSource(nextSource);
    if (JSON.stringify(next) !== JSON.stringify(originalSettings)) await persistSettings(next);
    if (nextSource !== sketch.source) {
      await invoke("save_sketch", { path: sketch.path, source: nextSource, original: sketch.source });
      setSketch({ ...sketch, source: nextSource });
    }
    if (!isIdf && isMain && next.generator) await refreshFiles();
    if (!isMain && settingsDirty && settings.generator) problem = "Öffne und speichere den Hauptsketch, damit die Konfiguration wirkt.";
    setStatus(problem ? `Gespeichert, aber die Konfiguration hat einen Fehler: ${problem}` : "Gespeichert");
  }

  const setGenerator = (next: Partial<Generator>) => setSettings(current => ({ ...current, generator: { ...readGenerator(current.generator), ...next } }));

  /** Creates the file of a block next to the main sketch. */
  async function writeBlock(main: string, file: string, text: string) {
    const created = await invoke<Sketch>("create_sketch_file", { path: main, name: file });
    await invoke("save_sketch", { path: created.path, source: text, original: created.source });
  }

  /** Stores tasks together with the block files that belong to them. */
  async function changeTasks(next: Generator, message: string, files?: () => Promise<void>, text?: string) {
    await files?.();
    await saveCurrent({ ...settings, generator: next }, text);
    setStatus(message);
  }

  async function addBlock(kind: TaskKind) {
    // A block may be left over although its task is gone.
    const taken = sketchFiles.flatMap(file => /^task_(\w+)\.ino$/i.exec(file.name)?.[1] ?? []);
    const task = newTask(freeName({ cyclic: "zyklus", event: "ereignis", once: "einmalig" }[kind], generator, taken), kind, false);
    await changeTasks(addTask(generator, task), `Task «${task.name}» angelegt`, () => writeBlock(mainPath!, blockFile(task.name), blockStub(task)));
  }

  async function renameBlock(task: Task, name: string) {
    const [from, to] = [blockPath(task.name), blockPath(name)];
    const renamed = (text: string) => renameInCode(text, task.name, name);
    const own = blockPaths.includes(from) ? parked[from] : undefined;
    await changeTasks(renameTask(generator, task.name, name), `Task «${task.name}» heisst jetzt «${name}»`, async () => {
      if (!blockPaths.includes(from)) return;
      const moved = await invoke<Sketch>("rename_task_block", { path: mainPath, from: blockFile(task.name), to: blockFile(name) });
      const text = renamed(own?.source ?? moved.source);
      await invoke("save_sketch", { path: moved.path, source: text, original: own?.sketch.source ?? moved.source });
      forgetEditorStates([from]);
      setTabs(order => order.map(path => path === from ? to : path));
      // Other blocks may trigger this task.
      setParked(({ [from]: old, ...rest }) => ({
        ...Object.fromEntries(Object.entries(rest).map(([path, doc]) => [path, mainOf(doc.sketch) === mainPath ? { ...doc, source: renamed(doc.source) } : doc])),
        ...(old ? { [to]: { ...old, sketch: { ...moved, source: text }, source: text } } : {}),
      }));
      setEditorSession(value => value + 1);
    }, renamed(source));
  }

  async function removeBlock(task: Task) {
    if (!await ask(`Task «${task.name}» und seinen Code löschen? Das lässt sich nicht rückgängig machen.`,
      { title: "Task löschen", kind: "warning", okLabel: "Löschen", cancelLabel: "Abbrechen" })) return;
    await changeTasks(removeTask(generator, task.name), `Task «${task.name}» gelöscht`, async () => {
      await invoke("delete_task_block", { path: mainPath, name: blockFile(task.name) });
      await dropTabs([blockPath(task.name)]);
    });
  }

  // The block view works with the main sketch and keeps all blocks open beside it.
  useEffect(() => {
    if (inBlocks && !isMain && view === "editor" && !busy) void run(async () => showSketch(await invoke<Sketch>("open_sketch", { path: mainPath }), `${fileName(mainPath!)} geöffnet`));
  }, [inBlocks, isMain, mainPath, view, busy]);
  // While something runs, files and settings may not fit together yet, for example in the middle of renaming.
  const unread = inBlocks && isMain && !busy ? blockPaths.filter(path => !parked[path]) : [];
  useEffect(() => {
    if (!unread.length) return;
    let wanted = true;
    void Promise.all(unread.map(path => invoke<Sketch>("open_sketch", { path }))).then(read => {
      if (!wanted) return;
      setParked(kept => ({ ...Object.fromEntries(read.map(next => [next.path, { sketch: next, source: next.source, settings: originalSettings, originalSettings }])), ...kept }));
      setTabs(order => read.reduce((list, next) => addTab(list, next.path), order));
      // Their includes were there before, so they count as known.
      setEditorSession(value => value + 1);
    }, error => setStatus(String(error)));
    return () => { wanted = false; };
  }, [unread.join("|")]);

  function block(path: string): Block | undefined {
    const doc = path === sketch?.path ? activeDoc : parked[path];
    return doc && { name: fileName(path), path, text: doc.source, dirty: textDirty(doc) };
  }

  /** Editor of one block. */
  function blockEditor(path: string, actions: Ref<EditorActions>) {
    const shown = path === sketch?.path;
    return <CodeEditor key={`${path}-${editorSession}`} path={path} initial={shown ? source : parked[path].source} readOnly={busy} actions={actions} dark={theme === "dark"} help={editorHelp}
      change={text => shown ? setSource(text) : setParked(current => current[path] ? { ...current, [path]: { ...current[path], source: text } } : current)}
      save={() => { if (canSave) askSave(); }} />;
  }

  /** Saves every open file of these sketches. */
  async function saveOpen(mains: string[]) {
    if (activeDoc && mains.includes(mainOf(activeDoc.sketch))) await saveCurrent();
    for (const [path, doc] of Object.entries(parked)) {
      if (!mains.includes(mainOf(doc.sketch)) || !isDirty(doc)) continue;
      if (hasDirtySettings(doc)) await invoke("save_project_settings", { path, settings: doc.settings, original: doc.originalSettings });
      if (textDirty(doc)) await invoke("save_sketch", { path, source: doc.source, original: doc.sketch.source });
      setParked(current => ({ ...current, [path]: { ...doc, sketch: { ...doc.sketch, source: doc.source }, originalSettings: doc.settings } }));
    }
  }

  /** Saving by hand: a sketch of the library asks whether this is also a new version. */
  function askSave() {
    if (openGroup) setSaveDialog(true);
    else void run(() => mainPath ? saveOpen([mainPath]) : saveCurrent());
  }

  /** Saves the open sketch; with a title the whole project is also kept as the next version. */
  async function saveWithVersion(title?: string) {
    if (pending.current) throw new Error("Warte, bis der laufende Vorgang abgeschlossen ist.");
    pending.current = true;
    setBusy(true);
    try {
      await (mainPath ? saveOpen([mainPath]) : saveCurrent());
      if (title !== undefined && openGroup) {
        const version = nextVersionName(openGroup.versions);
        await invoke("save_group_version", { group: openGroup.name, version, note: title });
        await refreshPrograms();
        setStatus(`Gespeichert und als Version ${version} gesichert`);
      }
      setSaveDialog(false);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function refreshPorts() {
    const detected = await usbPorts.discover();
    setStatus(detected.length ? "USB-Port auswählen" : "Kein serieller Port gefunden");
  }

  useEffect(() => {
    void run(refreshPorts);
  }, []);

  usePortWatch(usbPorts, busy || usb.active, pending);

  async function scanForDevice() {
    if (pending.current) throw new Error("Warte, bis der laufende Vorgang abgeschlossen ist.");
    pending.current = true;
    setBusy(true);
    try {
      return await usbPorts.rescan();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function probeDevice(entry: SerialPort, boardId: string, baseline?: string[]) {
    if (pending.current) throw new Error("Warte, bis der laufende Vorgang abgeschlossen ist.");
    pending.current = true;
    setBusy(true);
    try {
      if (!await ask(`Basis-MAC auf ${entry.address} auslesen? Der ESP32 wird dafür kurz neu gestartet.`,
        { title: "ESP32 neu starten und lesen", kind: "warning" })) return undefined;
      return await invoke<EspIdentity>("probe_base_mac", { port: entry, board: boardId, baseline: baseline ?? null });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function assignDevice(device: Device, entry: SerialPort) {
    const recognized = matchDevice(entry, ports, devices);
    if (recognized && recognized.uid !== device.uid) {
      throw new Error("Dieser USB-Port gehört bereits zu einem anderen erkannten Gerät.");
    }
    usbPorts.assign(entry.address, device.uid);
  }

  /** Asks before overwriting the firmware and names the device; warns about a wrong or missing ESP. */
  function confirmUpload(what: string, target: SerialPort) {
    const found = portCheck.state === "wrong" ? devices.find(device => device.uid === portCheck.found) : undefined;
    const warning = uploadWarning(portCheck, found, assignedDevice);
    const where = targetDevice ? `«${targetDevice.name}» (${targetDevice.id}, ${target.address})` : target.address;
    return ask(`${warning && `${warning}\n\n`}${what} und die Firmware auf ${where} überschreiben? Prüfe das angeschlossene Board und den Port.`,
      { title: warning ? "Falscher ESP? Upload bestätigen" : "USB-Upload bestätigen", kind: "warning", okLabel: warning ? "Trotzdem hochladen" : "Hochladen", cancelLabel: "Abbrechen" });
  }

  /** Shows progress, runs one build or upload command and reports its output. */
  async function runBuild(upload: boolean, message: string, command: () => Promise<BuildResult>) {
    setLog("");
    showPanel("output");
    setBuilding(message);
    setStatus(message);
    const result = await command();
    const output = buildOutput(result);
    lastBuild.current = { success: result.success, output };
    setLog(output);
    if (result.success) codeHelp.retry();
    if (!result.success && parseDiagnostics(output, sourcePaths).length) showPanel("problems");
    const operation = upload ? "USB-Upload" : "Build";
    setStatus(result.success ? `${operation} erfolgreich` : `${operation} fehlgeschlagen`);
    return result.success;
  }

  async function buildIdf(upload: boolean) {
    if (!sketch) return false;
    if (upload && (!port || !await confirmUpload(`ESP-IDF-Projekt für «${settings.idfChip}» bauen`, port))) return false;
    await saveOpen([mainOf(sketch)]);
    return runBuild(upload, upload ? "ESP-IDF-Projekt wird gebaut und hochgeladen" : "ESP-IDF-Projekt wird gebaut", () => upload
      ? invoke<BuildResult>("upload_idf", { path: sketch.path, port })
      : invoke<BuildResult>("compile_idf", { path: sketch.path }));
  }

  async function build(upload = false, recovery?: LiveRun) {
    if (sketch && isIdf) return buildIdf(upload);
    if (!sketch || !board.id) return false;
    if (includeInstaller.active.current) {
      setStatus("Bibliotheksinstallation läuft noch");
      return false;
    }
    if (upload && !recovery && (boardMismatch || !port || !await confirmUpload(`Sketch für «${board.name}» kompilieren`, port))) return false;
    await saveOpen([mainOf(sketch)]);
    return runBuild(upload, upload ? "Sketch wird kompiliert und hochgeladen" : "Sketch wird kompiliert", () => upload
      ? invoke<BuildResult>("upload_sketch", { path: mainPath, port: recovery?.port ?? port, board: board.id, originalPort: recovery?.port ?? null })
      : invoke<BuildResult>("compile_sketch", { path: mainPath, board: board.id }));
  }

  /** Sends the open sketch to a board in the home network. */
  async function uploadOverWifi(address: string) {
    if (!sketch || !board.id) return;
    if (!await ask(`Sketch für «${board.name}» kompilieren und das Programm auf dem ESP mit der Adresse ${address} überschreiben? Prüfe, ob es der richtige ist.`,
      { title: "Update über WLAN bestätigen", kind: "warning", okLabel: "Hochladen", cancelLabel: "Abbrechen" })) return;
    await saveOpen([mainOf(sketch)]);
    if (await runBuild(true, "Sketch wird kompiliert und über WLAN hochgeladen", () =>
      invoke<BuildResult>("upload_over_wifi", { path: mainPath, board: board.id, address }))) setStatus("Programm über WLAN hochgeladen");
  }

  /** Runs the program on this PC instead of on a board. */
  async function simulate() {
    if (!sketch) return;
    if (!simulator.addon.ready) return showPanel("simulator");
    await saveOpen([mainOf(sketch)]);
    simulator.reset();
    const started = await runBuild(false, "Programm wird für den Simulator gebaut", () =>
      invoke<BuildResult>("start_simulator", isIdf ? { path: sketch.path, board: null } : { path: mainPath, board: board.id }));
    if (!started) return;
    showPanel("simulator");
    setStatus("Programm läuft im Simulator");
  }

  /** Files of this sketch that are open but not shown; clangd has to know their unsaved text as well. */
  const parkedHere = Object.values(parked).filter(doc => mainOf(doc.sketch) === mainPath);
  useEffect(() => {
    for (const doc of parkedHere) codeHelp.help?.sync(doc.sketch.path, doc.source);
  }, [codeHelp.help, parked, mainPath]);
  const editorHelp: EditorHelp | undefined = codeHelp.help && {
    help: codeHelp.help,
    quiet: sketchFiles.filter(file => /\.ino$/i.test(file.name)).length > 1,
    open(place) {
      const file = sourcePaths?.find(path => fileKey(path) === fileKey(place.path));
      if (file && !pending.current) void run(() => openTab(file, place.line + 1, place.character + 1));
      else setStatus(`${t("Definiert in")} ${fileName(place.path)}, ${t("Zeile")} ${place.line + 1}`);
    },
    edit(edits) {
      const found = [...edits].map(([path, changes]) => ({ changes, doc: parkedHere.find(doc => fileKey(doc.sketch.path) === fileKey(path)) }));
      if (found.some(entry => !entry.doc)) return false;
      setParked(current => ({ ...current, ...Object.fromEntries(found.map(({ doc, changes }) =>
        [doc!.sketch.path, { ...doc!, source: applyEdits(doc!.source, changes, offsetAt) }])) }));
      // The file beside takes its text only when it is mounted.
      setEditorSession(value => value + 1);
      return true;
    },
    say: setStatus,
  };

  async function importLibrary() {
    if (!sketch) return;
    const folder = await open({ title: "Arduino-Bibliotheksordner auswählen", directory: true });
    if (typeof folder !== "string") return;
    const name = await invoke<string>("import_sketch_library", { path: mainPath, source: folder });
    setStatus(`Bibliothek «${name}» importiert`);
  }

  async function startLiveTest(inputs: TestPin[], buses: Bus[]) {
    if (!port || !usb.connected) return;
    if (liveRun && (usbKey(liveRun.port) ? usbKey(liveRun.port) !== usbKey(port) : liveRun.port.address !== port.address)) {
      setTestStatus("Beende zuerst den Live-Test auf dem ursprünglichen USB-Gerät.");
      return;
    }
    const profile = testBoards.find(entry => entry.id === testBoard);
    if (!profile) return;
    if (targetDevice && targetDevice.board !== "esp32s3" && targetDevice.board !== profile.id) {
      setTestStatus("Das Testprofil passt nicht zum zugeordneten Gerät.");
      return;
    }
    let buildId: string | null = null;
    try {
      buildId = await invoke<string | null>("firmware_recovery", { port });
    } catch (error) {
      setLog(String(error));
    }
    const recoveryNotice = buildId
      ? "OpenMCI hat die zuletzt erfolgreich hochgeladene Firmware für dieses USB-Gerät geprüft."
      : "Für dieses USB-Gerät ist kein geprüftes Abbild zum Wiederherstellen verfügbar.";
    if (!await ask(
      `Das Testprogramm überschreibt das laufende Programm auf ${port.address} (${profile.name}). ${recoveryNotice} Die Ausgänge bleiben hochohmig, bis du einen Wert setzt.${buses.length ? " Die Leitungen der Anschlüsse (UART, I2C, SPI, CAN) sind dagegen sofort aktiv. Prüfe vorher die Verkabelung; die Pins vertragen nur 3,3 V." : ""}`,
      { title: "Firmware überschreiben?", kind: "warning", okLabel: "Testprogramm hochladen", cancelLabel: "Abbrechen" },
    )) return;

    setTestStatus("Testprogramm wird vorbereitet und hochgeladen …");
    setBuilding("Live-Testprogramm wird vorbereitet und hochgeladen");
    setLog("");
    try {
      await usb.disconnect();
      setLiveRun({ port, board: profile.id, buildId });
      const result = await invoke<BuildResult>("flash_live_test", { port, board: profile.id, pins: inputs, buses });
      setLog(buildOutput(result));
      if (!result.success) {
        showPanel("output");
        setTestStatus("Das Testprogramm konnte nicht geladen werden.");
        return;
      }

      setBuilding("");
      setTestStatus("Testprogramm geladen. Suche den USB-Port nach dem Neustart …");
      const identity = usbKey(port);
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 700));
        const found = await invoke<SerialPort[]>("list_ports");
        usbPorts.setPorts(found);
        const matches = found.filter(entry => identity
          ? usbKey(entry) === identity
          : entry.address === port.address && entry.properties.vid === port.properties.vid && entry.properties.pid === port.properties.pid);
        if (matches.length === 1) {
          setPortAddress(matches[0].address);
          usb.connect(matches[0], 115200);
          showPanel("serial");
          setTestStatus("Testprogramm geladen. Die Eingangswerte erscheinen, sobald das Board sie sendet.");
          return;
        }
      }
      setPortAddress("");
      setTestStatus("Testprogramm geladen. Wähle den USB-Port erneut und klicke auf «Verbinden».");
    } catch (error) {
      showPanel("output");
      setLog(String(error));
      setTestStatus("Der Testablauf wurde unterbrochen. Details stehen in der Build-Ausgabe.");
    }
  }

  function changeView(next: View) {
    if (busy) return;
    if (view === "live" && liveRun && next !== "live") {
      setExitView(next);
      return;
    }
    setView(next);
    if (next === "programs") void run(refreshPrograms);
  }

  async function finishLive(action: "keep" | "restore" | "upload") {
    if (!liveRun || !exitView) return;
    if (usb.active) await usb.disconnect();
    if (action === "restore") {
      if (!liveRun.buildId) return;
      setBuilding("Letzte Firmware wird wiederhergestellt");
      const result = await invoke<BuildResult>("restore_uploaded_firmware", { port: liveRun.port, buildId: liveRun.buildId });
      setLog(buildOutput(result));
      if (!result.success) {
        setStatus("Wiederherstellung fehlgeschlagen");
        return;
      }
      setStatus("Letzte Firmware wiederhergestellt");
    } else if (action === "upload") {
      if (board.id !== liveRun.board || !await build(true, liveRun)) return;
    }
    setLiveRun(undefined);
    setExitView(undefined);
    setView(exitView);
    if (exitView === "programs") await refreshPrograms();
  }

  function chooseProjectBoard(id: string) {
    setSettings(current => ({ ...current, board: id, activeLayout: "" }));
    setLayoutName("");
    setLayoutChoice("");
    setLiveBoard(undefined);
    setTestStatus("");
  }

  const layoutControls = <div className="live-board">
    <button onClick={() => setStandalone(true)}>Freie Pinprofile</button>
    <label>Board für diesen Sketch <select disabled={busy} value={hasLayout ? board.id : ""} onChange={event => chooseProjectBoard(event.target.value)}>
      <option value="">Board wählen</option>
      {testBoards.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
    </select></label>
    {settings.layouts.length > 0 && <div className="layout-row">
      <label>Layouts <select disabled={busy} value={layoutChoice} onChange={event => setLayoutChoice(event.target.value)}>
        <option value="">Layout wählen</option>
        {settings.layouts.map(layout => <option key={layout.name} value={layout.name}>{layout.name}</option>)}
      </select></label>
      <button disabled={busy || !layoutChoice} onClick={() => void run(loadNamedLayout)}>Layout laden</button>
    </div>}
    {hasLayout && <div className="layout-row">
      <label>Layoutname <input aria-label="Layoutname" value={layoutName} maxLength={60} disabled={busy} onChange={event => setLayoutName(event.target.value)} /></label>
      <button disabled={busy || !layoutName.trim()} onClick={() => void run(saveNamedLayout)}>Layout speichern</button>
    </div>}
    {(settingsDirty || settings.activeLayout) && <p role="status">{settingsDirty ? "Ungespeicherte Pinbelegung" : `Aktives Layout: ${settings.activeLayout}`}</p>}
    {pinsRead.length > 0 && <div className="pins-read">
      <strong>Aus dem Code gelesen</strong>
      <ul>{pinsRead.map(pin => <li key={pin.gpio}>
        <button className="include-link" disabled={busy} title="Im Code zeigen" onClick={() => void run(() => openTab(pin.path, pin.line))}>GPIO {pin.gpio}</button>
        <span>{modes[pin.mode]}</span>{pin.name && <code>{pin.name}</code>}
        {!pinsFromCode[pin.gpio] && <span className="muted">nicht auf der Stiftleiste</span>}
      </li>)}</ul>
      <button disabled={busy || !pinsNew.length} title={pinsNew.length ? "Trägt diese Pins in die Pinbelegung des Sketches ein" : "Alle Pins sind schon eingetragen"}
        onClick={() => { setSettings(withPins(settings, board.id, pinsKnown)); setStatus("Pins aus dem Code übernommen. Speichern nicht vergessen."); }}>In die Pinbelegung übernehmen</button>
    </div>}
  </div>;
  const profileControls = <div className="live-board">
    {sketch && <button onClick={() => setStandalone(false)}>Pinbelegung des Sketches</button>}
    <label>Board für Pinprofil <select disabled={busy} value={profileBoard} onChange={event => {
      setProfileBoard(event.target.value);
      setProfilePins({});
      setProfileName("");
    }}>
      {testBoards.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
    </select></label>
    <label>Gespeichertes Profil <select disabled={busy} value="" onChange={event => {
      const profile = pinProfiles.find(entry => entry.name === event.target.value);
      if (!profile) return;
      setProfileName(profile.name);
      setProfileBoard(profile.board);
      setProfilePins(profile.pins);
    }}>
      <option value="">Profil laden</option>
      {pinProfiles.map(profile => <option key={profile.name}>{profile.name}</option>)}
    </select></label>
    <label>Profilname <input value={profileName} maxLength={60} onChange={event => setProfileName(event.target.value)} /></label>
    <button disabled={busy || !profileName.trim()} onClick={() => void run(savePinProfile)}>Pinprofil speichern</button>
    {sketch && <button disabled={busy} onClick={() => void run(async () => {
      if (!await ask("Das gewählte Board und diese Pinbelegung dem offenen Sketch zuordnen?", "Pinprofil übernehmen")) return;
      const next = withPins({ ...settings, board: profileBoard, activeLayout: "" }, profileBoard, profilePins);
      await persistSettings(next);
      setLayoutChoice("");
      setLayoutName("");
      setLiveBoard(undefined);
      setStandalone(false);
      setStatus("Pinprofil dem Sketch zugeordnet");
    })}>Profil dem Sketch zuordnen</button>}
  </div>;

  const espState: EspState = !settings.device ? "none" : portCheck.state === "free" ? "none" : portCheck.state;
  const compileReason = !sketch ? "Öffne zuerst einen Sketch"
    : isIdf ? idfBuildBlocker(settings.idfChip, settings.idfVersion, idfInstalls)
    : !board.id ? "Wähle zuerst ein Board" : toolBlocker(toolStatus, board.fqbn);
  const uploadReason = compileReason ?? (liveRun ? "Beende zuerst den Live-Test" : usb.active ? "Trenne zuerst die USB-Verbindung"
    : !port ? "Wähle zuerst links einen USB-Port" : !isIdf && boardMismatch ? "Gerät und Sketch haben verschiedene Boardprofile" : undefined);
  const helpTexts = { none: "", off: "", missing: "Schreibhilfe einrichten", preparing: "Schreibhilfe wird vorbereitet", ready: "Schreibhilfe", failed: "Schreibhilfe nicht bereit" };
  const helpStatus = view === "editor" && helpTexts[codeHelp.state] ? {
    text: t(helpTexts[codeHelp.state]),
    title: codeHelp.error || t("Vorschläge beim Schreiben, Erklärungen und Fehler"),
    click: () => codeHelp.state === "failed" ? codeHelp.retry() : changeView("setup"),
  } : undefined;
  const simulateReason = compileReason ?? simulatorBlocker(isIdf ? settings.idfChip ?? "" : "", isIdf ? "" : board.fqbn);
  const archiveReason = liveRun ? "Beende zuerst den Live-Test" : usb.active ? "Trenne zuerst die USB-Verbindung" : !port ? "Wähle zuerst links einen USB-Port" : undefined;
  // Git works on the whole project in the library, or on the folder of a single sketch.
  const gitGroup = openGroup ?? (sketch ? undefined : projectGroups.find(group => group.name === libraryProject));
  const gitFolder = gitGroup ? projectFolder(gitGroup.name) : mainPath?.replace(/[\\/][^\\/]*$/, "");
  const gitMains = gitGroup ? gitGroup.targets.map(target => target.path) : mainPath ? [mainPath] : [];
  const canCompile = !busy && !includeInstaller.running && !compileReason;
  const canUpload = !busy && !includeInstaller.running && !uploadReason;
  const canSave = !busy && (dirty || settingsDirty || (rtosMode || foundMode) && parkedHere.some(isDirty));
  const connectionWarnings = [
    ...(assignedDevice && board.id && assignedDevice.board !== board.id ? ["Der zugeordnete ESP hat ein anderes Boardprofil als der Sketch."] : []),
    ...(boardMismatch ? ["Gerät am Port und Sketch verwenden verschiedene Boardprofile."] : []),
    ...(unregisteredUsbPorts.length ? ["Neues USB-Gerät erkannt. Erfasse es unter «Meine Geräte»."] : []),
  ];
  /** Like `run`, but hands result and error to Claude Code. */
  async function runForClaude<T>(action: () => Promise<T>): Promise<T> {
    if (pending.current) throw new Error("Warte, bis der laufende Vorgang abgeschlossen ist.");
    pending.current = true;
    setBusy(true);
    lastBuild.current = undefined;
    try {
      return await action();
    } finally {
      setBuilding("");
      pending.current = false;
      setBusy(false);
    }
  }
  const buildForClaude = (action: () => Promise<unknown>) => runForClaude(async () => { await action(); return lastBuild.current; });

  async function writeForClaude(path: string, text: string) {
    if (path === sketch?.path) return saveCurrent(settings, text);
    const doc = parked[path];
    const read = doc?.sketch ?? await invoke<Sketch>("open_sketch", { path });
    await invoke("save_sketch", { path, source: text, original: read.source });
    const saved = { ...read, source: text };
    if (doc) {
      setParked(current => ({ ...current, [path]: { ...doc, sketch: saved, source: text } }));
      // Editors beside take their text only when they are mounted.
      setEditorSession(value => value + 1);
    } else if (!inBlocks) await showSketch(saved, `${fileName(path)} geöffnet`);
    await refreshFiles();
  }

  const claude = useClaude({
    sketch: sketch && { main: isIdf ? sketch.path : mainPath!, idf: isIdf, files: sketchFiles.length ? sketchFiles : [{ name: fileName(sketch.path), path: sketch.path }] },
    board: board.id, boards, groups: projectGroups,
    facts: { projekt: openProject, ungespeichert: unsaved.current, port: port?.address, meldung: status,
      fehler: diagnostics.map(issue => `${fileName(issue.file)}:${issue.row}: ${issue.message}`),
      ...(sketch && !isIdf ? { programmart: rtosMode || foundMode ? "FreeRTOS" : "normal", pins: pinAssignments,
        pins_im_code: pinsRead.map(pin => `GPIO ${pin.gpio}: ${pin.mode}${pin.name && ` (${pin.name})`}`) } : {}),
      ...(found.tasks.length ? { erkannte_tasks: found.tasks.map(task => task.id) } : {}) },
    layout: sketch && !isIdf ? layoutFor(board.id) : undefined,
    setPins: pins => runForClaude(() => persistSettings(withPins(settings, board.id, pins))),
    blocked: { compile: compileReason, upload: uploadReason, change: liveRun ? "Beende zuerst den Live-Test" : undefined,
      simulate: simulateReason ?? (simulator.addon.ready ? undefined : "Der Simulator ist noch nicht installiert («Werkzeuge einrichten»)") },
    serial: { connected: usb.connected, status: usb.status, lines: usb.lines.map(line => line.text), disconnect: usb.disconnect,
      connect: port && !usb.active ? baud => { usb.connect(port, baud); showPanel("serial"); } : undefined },
    simulator,
    read: currentSource,
    write: (path, text) => runForClaude(() => writeForClaude(path, text)),
    addFile: async name => {
      const { path } = await runForClaude(() => invoke<Sketch>("create_sketch_file", { path: isIdf ? sketch!.path : mainPath, name }));
      await refreshFiles();
      return path;
    },
    create: (project, name, isNew) => createInLibrary({ project, sketch: name, create: isNew, importFile: false, rtos: false }),
    open: path => runForClaude(async () => showSketch(await invoke<Sketch>("open_sketch", { path }), `${fileName(path)} geöffnet`)),
    setBoard: id => runForClaude(async () => {
      chooseProjectBoard(id);
      await persistSettings({ ...settings, board: id, activeLayout: "" });
    }),
    compile: () => buildForClaude(() => build()),
    simulate: () => buildForClaude(simulate),
    upload: () => buildForClaude(() => build(true)),
    searchLibraries: query => invoke("search_libraries", { query }),
    installLibrary: (library, version) => runForClaude(async () => {
      if (!await ask(`Claude Code möchte die Arduino-Bibliothek «${library}» ${version} installieren. Erlauben?`,
        { title: "Bibliothek installieren", kind: "warning", okLabel: "Installieren", cancelLabel: "Abbrechen" })) return undefined;
      const result = await invoke<BuildResult>("install_catalogue_library", { name: library, version });
      return { success: result.success, output: buildOutput(result) };
    }),
    saveVersion: async title => {
      if (!openGroup) throw new Error("Versionen gibt es nur für Sketches der Projektbibliothek.");
      await saveWithVersion(title);
    },
  }, () => pending.current || includeInstaller.active.current, setStatus);

  function toggleMonitor() {
    if (monitorOpen) setPanelOpen(false);
    else showPanel("serial");
  }

  // Keyboard shortcuts like in the Arduino IDE. A ref keeps the handler current without re-binding.
  const shortcuts = useRef<(event: KeyboardEvent) => void>(undefined);
  shortcuts.current = event => {
    if (!event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    // The code editor saves the file it shows itself.
    if (key === "s" && (event.target as Element).closest?.(".cm-editor")) return;
    const action =
      key === "r" && !event.shiftKey ? () => { if (canCompile) void run(async () => { await build(); }); }
      : key === "u" && !event.shiftKey ? () => { if (canUpload) void run(async () => { await build(true); }); }
      : key === "s" && !event.shiftKey ? () => { if (canSave) askSave(); }
      : key === "m" && event.shiftKey ? toggleMonitor
      : key === "b" && !event.shiftKey ? () => setSidebarOpen(value => !value)
      : key === "f" && event.shiftKey ? () => showPanel("search")
      : key === "j" && !event.shiftKey ? () => setPanelOpen(value => !value)
      : undefined;
    if (!action) return;
    event.preventDefault();
    action();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => shortcuts.current?.(event);
    // Before the code editor, which would otherwise keep Ctrl+U and Ctrl+Shift+M for itself.
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const progress = (building || includeInstaller.running) && <span className="toolbar-progress" role="status">
    <span className="spinner" aria-hidden="true" />{building || "Bibliotheken werden geprüft"} …
  </span>;

  return (
    <div className="app" data-sidebar={sidebarOpen}>
      <ConfirmHost />
      <Toolbar sketchName={name && `${openProject ? `${leafName(openProject)} › ` : ""}${name.replace(/\.ino$/, "")}`} dirty={[activeDoc, ...Object.values(parked)].some(doc => doc && isDirty(doc) && mainOf(doc.sketch) === mainPath)}
        device={assignedDevice ? deviceCaption(assignedDevice) : undefined}
        compile={{ disabled: !canCompile, reason: compileReason, run: () => void run(async () => { await build(); }) }}
        upload={{ disabled: !canUpload, reason: uploadReason, run: () => void run(async () => { await build(true); }) }}
        simulate={{ disabled: busy || includeInstaller.running || !!simulateReason, reason: simulateReason, run: () => void run(simulate) }}
        create={{ disabled: busy || !!liveRun, run: () => askNew(openProject ?? (view === "programs" ? libraryProject : undefined)) }}
        open={{ disabled: busy || !!liveRun, run: () => changeView("programs") }}
        save={{ disabled: !canSave, run: askSave }}
        building={progress} theme={theme} toggleTheme={toggleTheme} about={() => setAboutOpen(true)} />
      <ActivityBar view={view} disabled={busy} sidebarOpen={sidebarOpen} toggleSidebar={() => setSidebarOpen(value => !value)}
        badges={{ editor: dirty, config: settingsDirty, devices: unregisteredUsbPorts.length > 0 }}
        change={next => {
          if (next === "libraries") setLibraryContext(undefined);
          changeView(next);
        }} />
      {sidebarOpen && <ConnectionPanel ports={ports} pairs={pairs} portAddress={portAddress} setPortAddress={setPortAddress} deviceAt={deviceAt}
        busy={busy} usbActive={usb.active} refreshPorts={() => void run(refreshPorts)} assignPort={() => changeView("devices")}
        toggleUsb={() => { usb.toggle(); showPanel("serial"); }}
        sketchOpen={!!sketch} devices={devices} inventoryLoaded={inventory.loaded} assigned={settings.device} espState={espState}
        setAssigned={device => void run(async () => { if (mainPath) await assignSketch(mainPath, device); })}
        warnings={connectionWarnings} boardName={board.name} openBoards={() => changeView("boards")}
        monitorOpen={monitorOpen} toggleMonitor={toggleMonitor} />}
      {exitView && liveRun && <dialog ref={recoveryDialog} className="dialog" onCancel={event => {
        event.preventDefault();
        if (!busy) setExitView(undefined);
      }}>
        <h2>Live-Test beenden</h2>
        <p>{liveRun.buildId ? "Die zuletzt bestätigte Firmware ist für dieses USB-Gerät verfügbar." : "Für dieses USB-Gerät gibt es kein geprüftes Abbild zum Wiederherstellen."}</p>
        <div className="dialog-actions dialog-actions-stack">
          <button className="primary" disabled={busy || !liveRun.buildId} onClick={() => void run(() => finishLive("restore"))}>Letzte Firmware wiederherstellen</button>
          <button disabled={busy || !sketch || board.id !== liveRun.board || !usbKey(liveRun.port)}
            onClick={() => void run(() => finishLive("upload"))}>Aktuellen Sketch kompilieren und hochladen</button>
          <button disabled={busy} onClick={() => void run(() => finishLive("keep"))}>Testprogramm drauflassen</button>
          <button className="ghost" disabled={busy} onClick={() => setExitView(undefined)}>Zurück zum Live-Test</button>
        </div>
        {building && <p role="status" className="dialog-progress"><span className="spinner" aria-hidden="true" /> {building} …</p>}
        {!busy && /fehlgeschlagen/i.test(status) && <p role="alert" className="callout danger">{status} {log.split(/\r?\n/).filter(Boolean).at(-1)}</p>}
      </dialog>}
      {newDialog && <NewSketchDialog groups={projectGroups} folders={projectFolders} project={newDialog.project} parent={newDialog.folder} folder={libraryFolder}
        templates={[...builtInTemplates, ...extensions.flatMap(entry => entry.extension?.templates ?? [])]}
        close={() => setNewDialog(undefined)} submit={createInLibrary} />}
      {aboutOpen && <AboutDialog close={() => setAboutOpen(false)} />}
      {saveDialog && openGroup && <SaveDialog project={leafName(openGroup.name)} version={nextVersionName(openGroup.versions)}
        close={() => setSaveDialog(false)} save={saveWithVersion} />}
      <main className="workspace" aria-label="Arbeitsbereich">
        <Suspense fallback={<p className="panel-empty" role="status">Wird geladen …</p>}>
        {sketch && <div className="editor-pane" hidden={view !== "editor"}>
          <div className="editor-head">
            <div className="file-tabs" role="tablist" aria-label="Offene Dateien">
              {tabs.filter(path => !inBlocks || !blockPaths.includes(path)).map(path => {
                const doc = path === sketch.path ? activeDoc : parked[path];
                return <span key={path} className="file-tab" data-active={path === sketch.path} title={path}
                  onAuxClick={event => { if (event.button === 1 && !busy) void run(() => closeTab(path)); }}>
                  <button role="tab" className="file-tab-name" aria-selected={path === sketch.path} disabled={busy} onClick={() => void run(() => openTab(path))}>
                    <Icon name="code" size={14} />{fileName(path)}{doc && textDirty(doc) && <span className="dirty-dot" aria-label="ungespeichert" />}
                  </button>
                  <button className="file-tab-close" disabled={busy} aria-label={`${fileName(path)} schliessen`} title="Schliessen" onClick={() => void run(() => closeTab(path))}>×</button>
                </span>;
              })}
            </div>
            <span className="editor-head-spacer" />
            {(!isIdf || hasFound) && <select className="split-choice" aria-label="Programmierart" title={rtosReason ?? "Normal programmieren oder mit FreeRTOS-Tasks in Blöcken"} value={rtosMode || foundMode ? "rtos" : ""} disabled={busy || !!rtosReason && !rtosMode && !hasFound}
              onChange={event => {
                const on = !!event.target.value;
                // What was found is only another view of the same code; nothing has to be saved for it.
                if (hasFound) setAsText(list => [...list.filter(path => path !== mainPath), ...on ? [] : [mainPath!]]);
                if (!hasFound || !on && generator.rtos) setGenerator({ rtos: on });
                setRtosTab("blocks");
              }}>
              <option value="">Normal</option>
              <option value="rtos">FreeRTOS</option>
            </select>}
            {(rtosMode || foundMode) && <div className="view-choice" role="tablist" aria-label="Ansicht">{rtosTabs.map(([id, label, title]) =>
              <button key={id} role="tab" aria-selected={rtosTab === id} title={title} onClick={() => { setRtosTab(id); setBlockFocus(undefined); }}>{label}</button>)}</div>}
            {!inBlocks && !inFound && tabs.length > 1 && <select className="split-choice" aria-label="Zweite Datei daneben anzeigen" value={splitPath} disabled={busy} onChange={event => setSplitPath(event.target.value)}>
              <option value="">Nicht geteilt</option>
              {tabs.filter(path => path !== sketch.path && parked[path]).map(path => <option key={path} value={path}>Daneben: {fileName(path)}</option>)}
            </select>}
            <button className="icon-btn" disabled={busy || !gitFolder} title="PowerShell im Projektordner öffnen" aria-label="PowerShell im Projektordner öffnen"
              onClick={() => void invoke("open_terminal", { folder: gitFolder }).catch(error => setStatus(String(error)))}><Icon name="terminal" size={16} /></button>
            {!inBlocks && !inFound && <>{editorHelp && <button className="icon-btn" disabled={busy} title={withKeys(t("Code ordnen"), "format")} aria-label={t("Code ordnen")} onClick={() => editor.current?.format()}><Icon name="format" size={16} /></button>}
            <button className="icon-btn" disabled={busy} title={withKeys(t("Rückgängig"), "undo")} aria-label="Rückgängig" onClick={() => editor.current?.undo()}><Icon name="undo" size={16} /></button>
            <button className="icon-btn" disabled={busy} title={withKeys(t("Wiederholen"), "redo")} aria-label="Wiederholen" onClick={() => editor.current?.redo()}><Icon name="redo" size={16} /></button></>}
          </div>
          {isIdf && <IdfPanel chip={settings.idfChip ?? ""} version={settings.idfVersion ?? ""} installs={idfInstalls} disabled={busy}
            change={next => setSettings({ ...settings, ...next })} />}
          {inFound ? <FoundView tab={rtosTab} found={found} sources={sources} path={sketch.path} cores={chipOf(layoutFor(board.id)).cores} busy={busy} change={setSource} setStatus={setStatus}
            openAt={(path, line) => void run(() => openTab(path, line))} openFile={path => void run(() => openTab(path))}
            editor={(id, text, change, actions) => <CodeEditor key={id} path={id} initial={text} readOnly={busy} change={change} actions={actions} dark={theme === "dark"} save={() => { if (canSave) askSave(); }} />} />
          : inBlocks && isMain ? <RtosView found={found} openAt={(path, line) => {
              if (path !== mainPath) return void run(() => openTab(path, line));
              setRtosTab("text");
              setTimeout(() => editor.current?.jump(line, 1), 80);
            }} tab={rtosTab} generator={generator} set={setGenerator} board={board} result={generateFrom(generator)} busy={busy}
            main={block(sketch.path)!} mainActions={editor} editor={blockEditor} focus={blockFocus} setStatus={setStatus}
            blocks={Object.fromEntries(generator.tasks.flatMap(task => { const found = block(blockPath(task.name)); return found ? [[task.name, found]] : []; }))}
            add={kind => void run(() => addBlock(kind))} rename={(task, name) => void run(() => renameBlock(task, name))} remove={task => void run(() => removeBlock(task))}
            create={task => void run(() => changeTasks(generator, `Block für «${task.name}» angelegt`, () => writeBlock(mainPath!, blockFile(task.name), blockStub(task))))} />
          : <div className="editor-with-properties">
            <div className="editor-source">
              <CodeEditor key={editorSession} path={sketch.path} initial={source} readOnly={busy} change={setSource} actions={editor} dark={theme === "dark"}
                save={() => { if (canSave) askSave(); }} help={editorHelp} />
            </div>
            {parked[splitPath] && <div className="editor-source editor-split">
              <p className="split-name">{fileName(splitPath)}</p>
              <CodeEditor key={`${splitPath}-${editorSession}`} path={splitPath} initial={parked[splitPath].source} readOnly={busy} actions={splitEditor} dark={theme === "dark"}
                change={text => setParked(current => current[splitPath] ? { ...current, [splitPath]: { ...current[splitPath], source: text } } : current)}
                save={() => void run(() => saveOpen([mainOf(parked[splitPath].sketch)]))} help={mainOf(parked[splitPath].sketch) === mainPath ? editorHelp : undefined} />
            </div>}
            <aside className="editor-properties" aria-label="Dateien und Bibliotheken">
              <FilesPanel files={sketchFiles} active={sketch.path} busy={busy} open={path => void run(() => openTab(path))}
                create={name => run(async () => {
                  const created = await invoke<Sketch>("create_sketch_file", { path: sketch.path, name });
                  await showSketch(created, `${name} angelegt`);
                  await refreshFiles(created.path);
                })} />
              {!isIdf && isMain && <><h2>Bibliotheken im Sketch</h2>
              <div aria-live="polite">
                {!includeInstaller.headers.length && <p className="muted">Keine Bibliotheks-Includes im Hauptsketch.</p>}
                {includeInstaller.headers.length > 0 && !board.id && <p className="muted">Wähle ein Board, um die Includes zu prüfen.</p>}
                {includeInstaller.error && <p role="status">{includeInstaller.error}</p>}
                {includeInstaller.headers.map(header => {
                  const finding = includeInstaller.findings?.find(entry => entry.header === header);
                  return <div className="include-property" data-status={finding?.status ?? "pending"} key={header}>
                    <strong><span className="include-dot" aria-hidden="true" />{header}</strong>
                    <p>{finding?.detail ?? (board.id ? "Prüfung ausstehend" : "Kein Board gewählt")}</p>
                    {finding && (finding.location || finding.status !== "available") && <button type="button" className="include-link"
                      disabled={busy} onClick={() => {
                        setLibraryContext(finding);
                        changeView("libraries");
                      }}>
                      {finding.location ? "Lokale Bibliothek anzeigen" : finding.candidates.length ? "Treffer und Versionen" : "Im Katalog suchen"}
                    </button>}
                  </div>;
                })}
              </div></>}
            </aside>
          </div>}
        </div>}
        {view === "setup" && <SetupPage codeHelp={codeHelp} simulator={simulator.addon} status={toolStatus} busy={busy} run={action => void run(action)} setStatus={setStatus}
          refresh={async () => {
            await refreshTools();
            // Before the setup no ports are read at all.
            if (!usb.active) await usbPorts.rescan().catch(() => undefined);
          }} />}
        {view === "editor" && !sketch && <WelcomePage busy={busy || !!liveRun} groups={projectGroups}
          toolsMissing={setupNeeded(toolStatus)} openSetup={() => changeView("setup")} newProject={() => askNew(undefined, "")}
          openProject={project => { setLibraryProject(project); changeView("programs"); }}
          openPrograms={() => { setLibraryProject(""); setBrowseFolder(""); changeView("programs"); }}
          openFile={() => void run(openFile)} createIdf={() => void run(createIdfProject)} />}
        {view === "builds" && <BuildsPage key={mainPath} sketchPath={mainPath} busy={busy} run={action => void run(action)} flashReason={archiveReason} port={port} flash={flashBuild} />}
        {view === "settings" && <SettingsPage claude={claude} changeLanguage={next => { setLanguage(next); setShownLanguage(next); void showEnglish(next === "en"); }} current={{ sidebarOpen, panelOpen, panelTab, panelHeight }}
          apply={(layout: WindowLayout) => { setSidebarOpen(layout.sidebarOpen); setPanelOpen(layout.panelOpen); setPanelTab(layout.panelTab); setPanelHeight(layout.panelHeight); }} />}
        {view === "extensions" && <ExtensionsPage loaded={extensions} changed={next => { registerBoards(next, boards); setExtensions(next); }} busy={busy} run={action => void run(action)} setStatus={setStatus}
          templateSource={sketch && !isIdf && isMain && !rtosMode ? { source, generator: settings.generator } : undefined} />}
        {view === "git" && (gitFolder ? <GitPage key={gitFolder} folder={gitFolder} name={gitGroup ? leafName(gitGroup.name) : name ?? ""} busy={busy} run={action => void run(action)} setStatus={setStatus}
          saveAll={() => saveOpen(gitMains)} reload={async () => { await reloadOpen(gitMains, "git"); await refreshPrograms(); }}
          openFile={path => void run(() => openTab(`${gitFolder}\\${path.replaceAll("/", "\\")}`))} />
          : <div className="page"><header className="page-head"><h1>Git</h1></header><p className="callout warn">Öffne zuerst einen Sketch oder wähle ein Projekt.</p></div>)}
        {view === "libraries" && <div className="page"><LibraryManager key={libraryContext?.header ?? "catalogue"} context={libraryContext} busy={busy || includeInstaller.running}
          autoInstall={includeInstaller.enabled} setAutoInstall={includeInstaller.toggle}
          importLibrary={sketch ? () => void run(importLibrary) : undefined}
          bind={sketch && !isIdf ? { bound: settings.libraries ?? {}, change: libraries => persistSettings({ ...settings, libraries }) } : undefined}
          run={action => void run(action)} /></div>}
        <ProgramsPage hidden={view !== "programs"} groups={projectGroups} folders={projectFolders} devices={devices} sketchPath={mainPath}
          selected={libraryProject} select={setLibraryProject} folder={browseFolder} setFolder={setBrowseFolder} root={libraryFolder}
          newSketch={askNew} closeSketch={closeSketch}
          busy={busy} versionsKey={versionsKey} run={action => void run(action)} refresh={refreshPrograms} canChangeSketch={canChangeSketch}
          show={showSketch} showEditor={() => setView("editor")} saveOpen={saveOpen} setStatus={setStatus}
          currentSource={currentSource} restore={restoreVersion} document={documentProject}
          assignDevice={assignSketch} showDevices={() => changeView("devices")}
          multi={{
            ports,
            uidOn: (entry, all) => (devices.find(device => device.uid === assigned[entry.address]) ?? matchDevice(entry, all, devices))?.uid,
            uploadBlocked: liveRun ? "Beende zuerst den Live-Test" : usb.active ? "Trenne zuerst die USB-Verbindung"
              : includeInstaller.running ? "Bibliotheksinstallation läuft noch" : undefined,
            saveOpen,
            report: (text, message) => { setLog(text); setStatus(message); showPanel("output"); },
          }} />
        {view === "pins" && sketch && isIdf && !standalone && <div className="page"><p className="callout warn">
          Der Pin-Designer erzeugt Arduino-Code und ist für ESP-IDF-Projekte noch nicht verfügbar.</p>
          <p><button onClick={() => setStandalone(true)}>Freies Pinprofil öffnen</button></p></div>}
        {view === "pins" && sketch && !isIdf && !isMain && !standalone && <div className="page"><p className="callout warn">
          Die Pinbelegung gehört zum Hauptsketch {name}.</p>
          <p><button disabled={busy} onClick={() => void run(async () => { await openTab(mainPath!); setView("pins"); })}>Hauptsketch öffnen</button></p></div>}
        {view === "pins" && !(sketch && (isIdf || !isMain) && !standalone) && (!sketch || standalone
          ? <PinDesigner key={`standalone-${profileBoard}`} pins={profilePins} board={profileBoard}
            disabled={busy} tools={profileControls} change={setProfilePins} />
          : hasLayout
          ? <PinDesigner key={board.id} pins={pinAssignments} found={pinsFromCode} board={board.id} applied={hasPinDesign(source)} disabled={busy}
            tools={layoutControls}
            switchView={() => { setLiveBoard(board.id); setView("live"); }}
            apply={() => void run(async () => { showSource(pinSource(source)); setView("editor"); setStatus("Pin-Code im Sketch aktualisiert"); })}
            change={pins => setSettings(withPins(settings, board.id, pins))} />
          : <div className="page">
            <header className="page-head"><h1>Pin-Designer</h1><p>Wähle ein Board mit Pin-Grafik für diesen Sketch.</p></header>
            <section className="card">{layoutControls}</section>
          </div>)}
        {view === "config" && (!sketch || isIdf || !isMain || !board.id
          ? <div className="page"><header className="page-head"><h1>Konfiguration</h1></header><p className="callout warn">
            {!sketch ? "Öffne zuerst einen Sketch." : isIdf ? "Die Konfiguration erzeugt Arduino-Code und ist für ESP-IDF-Projekte noch nicht verfügbar."
              : !isMain ? `Die Konfiguration gehört zum Hauptsketch ${name}.` : "Wähle zuerst ein Board für diesen Sketch."}</p>
            {sketch && !isIdf && !isMain && <p><button disabled={busy} onClick={() => void run(async () => { await openTab(mainPath!); setView("config"); })}>Hauptsketch öffnen</button></p>}
            {sketch && !isIdf && isMain && <p><button onClick={() => changeView("boards")}>Board wählen</button></p>}</div>
          : <ConfigPage key={mainPath} path={mainPath!} wifi={{ upload: uploadOverWifi, reason: compileReason,
            async openSecrets(file) { await refreshFiles(); await openTab(file); } }} settings={settings} change={setSettings} board={board} pins={hasLayout ? pinAssignments : {}} devices={devices}
            openBlocks={() => { setGenerator({ rtos: true }); setRtosTab("blocks"); setView("editor"); }}
            readSources={readSources} mainSource={source} openAt={(path, line) => void run(() => openTab(path, line))}
            addFunctions={(tasks: Task[]) => { showSource(source + taskStubs(tasks)); setStatus(`${tasks.length === 1 ? "Funktion" : "Funktionen"} am Ende des Sketches eingefügt`); }}
            busy={busy} run={action => void run(action)} setStatus={setStatus} />)}
        {view === "boards" && <BoardsPage board={board} settings={settings} sketchOpen={!!sketch} busy={busy}
          choose={id => { chooseProjectBoard(id); setPortAddress(""); }}
          persist={persistSettings} run={action => void run(action)} setStatus={setStatus} openSetup={() => changeView("setup")} />}
        <div className="page" hidden={view !== "devices"}>
          <header className="page-head">
            <h1>Meine Geräte</h1>
            <p>Jeder ESP wird an seiner MAC-Adresse erkannt. Ordne ihn einem Sketch zu, damit nie das falsche Board überschrieben wird.</p>
          </header>
          {inventory.error ? <p role="alert" className="callout danger">{inventory.error}</p> : !inventory.loaded ? <p role="status">Geräteliste wird geladen …</p> :
            <DeviceInventory devices={devices} ports={ports} board={board.id || "esp32s3"} selectedPort={port}
              newUsbPorts={unregisteredUsbPorts} dismissUsbPort={usbPorts.dismissNew}
              discover={scanForDevice} probe={probeDevice} assign={assignDevice} deviceAt={deviceAt} save={next => void run(async () => {
                await storeDevices(next, devices);
                setInventory({ devices: next, loaded: true });
              })} label={device => void run(async () => {
                await refreshPrograms();
                setLabelDevice(device);
              })} />}
          {labelDevice && <LabelDialog key={labelDevice.uid} device={labelDevice} role={deviceRole(labelDevice)}
            close={() => setLabelDevice(undefined)} run={action => void run(action)} />}
        </div>
        {view === "live" && <LivePins key={testBoard} board={testBoard}
          pins={testBoard === board.id ? pinsKnown : pinsFor(settings, testBoard)}
          usb={usb}
          busy={busy} testStatus={testStatus} startTest={(inputs, buses) => void run(() => startLiveTest(inputs, buses))}
          nativeUsb={!port || isNativeUsb(port)}
          switchView={() => changeView("pins")}
          profileControl={<div className="live-board"><label>Testprofil <select value={testBoard} disabled={busy || usb.armed || !!projectTestBoard} onChange={event => { setLiveBoard(event.target.value); setTestStatus(""); }}>
            {testBoards.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select></label></div>} />}
        </Suspense>
      </main>
      {(panel => panelApart ? <PopOut title="OpenMCI" close={() => setPanelApart(false)}>{panel}</PopOut> : panel)(<BottomPanel apart={panelApart} setApart={setPanelApart} tab={panelTab} setTab={setPanelTab} open={panelOpen} setOpen={setPanelOpen} height={panelHeight} setHeight={setPanelHeight}
        log={log} status={status} diagnostics={diagnostics} usb={usb} serialHint={flashPair && !liveRun ? `${t("Dieses Board hat zwei Anschlüsse. Den seriellen Monitor bekommst du meist über")} ${flashPair.monitor.address}.` : undefined}
        simulatorRunning={simulator.running}
        simulator={<SimulatorPanel simulator={simulator} pins={pinsKnown} blocked={busy ? "Es läuft gerade ein anderer Vorgang" : simulateReason} start={() => void run(simulate)} />}
        plotter={<Suspense fallback={null}><PlotterPanel usb={usb} report={setStatus} /></Suspense>}
        search={<SearchPanel key={mainPath} path={sketch?.path} open={hit => { if (!busy && view !== "live") void run(() => openTab(hit.path, hit.line, hit.column)); }} />}
        jump={issue => {
          if (busy || view === "live") return;
          const named = issue.file.replaceAll("\\", "/").toLowerCase();
          const paths = sourcePaths ?? [];
          const file = paths.find(path => path.replaceAll("\\", "/").toLowerCase() === named) ?? paths.find(path => fileName(path) === fileName(issue.file));
          if (file) void run(() => openTab(file, issue.row, issue.column));
        }} />)}
      <StatusBar board={isIdf ? `ESP-IDF · ${settings.idfChip || "Chip wählen"}` : board.name} port={port?.address} device={assignedDevice ? deviceCaption(assignedDevice) : undefined}
        espState={espState} connected={usb.connected} status={status} busy={busy} problems={diagnostics.length} help={helpStatus}
        openBoards={() => changeView("boards")} openConnection={() => setSidebarOpen(true)} openProblems={() => showPanel("problems")} />
    </div>
  );
}

async function start() {
  document.documentElement.lang = language();
  watch(document.body);
  await showEnglish(language() === "en");
  // Boards of extensions must be known before the first page reads the list.
  const installed = await invoke<LoadedExtension[]>("load_extensions").catch(() => []) ?? [];
  registerBoards(installed, boards);
  createRoot(document.getElementById("root")!).render(<Studio installed={installed} />);
}
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) void import("./dev-mock").then(start);
else void start();
