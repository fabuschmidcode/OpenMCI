// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Finds tasks, queues, semaphores and their connections in a FreeRTOS program written by hand.
// It only reads: the program stays as it is. Pure data and text, so it can be tested without React or Tauri.
import { cppLanguage } from "@codemirror/lang-cpp";

export type SourceText = { path: string; text: string };
type Span = { from: number; to: number };
/** A number in the code. `editable`: it stands there as a plain number, so it can be changed in place. */
export type FoundNumber = Span & { text: string; value?: number; editable: boolean };
export type FoundKind = "cyclic" | "event" | "once" | "loop";
export type FoundTask = {
  /** Name to show, unique in the program. */
  id: string;
  /** Function the task runs; a lambda has none. */
  fn: string;
  path: string; line: number;
  /** Function that creates the task. */
  by: string;
  /** Created in a loop, so there are several of it. */
  many: boolean;
  handle?: string; stack?: FoundNumber; priority?: FoundNumber; core?: FoundNumber;
  kind: FoundKind;
  /** Pause between two runs in ms. */
  period?: FoundNumber;
  /** Where its code is; missing when the function is in none of the files. */
  body?: Span & { path: string; line: number; lambda: boolean };
};
export type FoundResourceKind = "mutex" | "semaphore" | "queue" | "events" | "stream" | "timer";
/** `gives` and `takes` name tasks, or functions that belong to no task such as an interrupt. */
export type FoundResource = { name: string; kind: FoundResourceKind; detail: string; path: string; line: number; gives: string[]; takes: string[] };
export type FoundStep = { kind: "start" | "stop" | "resume"; tasks: string[]; path: string; line: number }
  | { kind: "wait" | "signal"; text: string; path: string; line: number };
export type Found = {
  tasks: FoundTask[]; resources: FoundResource[];
  /** One task wakes another by a notification. */
  wakes: { from: string; to: string }[];
  /** What happens after switching on. Tasks missing here are created later. */
  flow: FoundStep[];
  /** setup() or app_main(). */
  entry: string;
  /** Arduino's loop() goes on as a task of its own. */
  loop: boolean;
  warnings: string[];
};

export const foundLabels: Record<FoundKind, string> = { cyclic: "Zyklisch", event: "Auf Ereignis", once: "Einmalig", loop: "Dauerschleife" };
export const foundResourceLabels: Record<FoundResourceKind, string> = {
  mutex: "Mutex", semaphore: "Semaphor", queue: "Queue", events: "Ereignisgruppe", stream: "Datenstrom", timer: "Timer",
};
export const nothingFound: Found = { tasks: [], resources: [], wakes: [], flow: [], entry: "", loop: false, warnings: [] };

/** Files worth reading: sources of the user, not what OpenMCI made or what came with a component. */
export const isScanned = (path: string) => /\.(ino|c|cc|cpp|h|hpp)$/i.test(path) && !/(^|[\\/])(core_studio_[^\\/]*|managed_components[\\/].*)$/i.test(path);

export type Node = ReturnType<typeof cppLanguage.parser.parse>["topNode"];
export type Arg = Span & { text: string; node: Node };
type Call = { name: string; node: Node; args: Arg[]; file: SourceText; owner?: Fn };
/** `start`: with the comment and qualifiers before it. */
type Fn = Span & { name: string; file: SourceText; start: number; lambda: boolean; calls: Call[]; node: Node };

/** Position of the arguments of each way to make a task. */
const makers: Record<string, { priority: number; handle?: number; core?: number }> = {
  xTaskCreate: { priority: 4, handle: 5 },
  xTaskCreatePinnedToCore: { priority: 4, handle: 5, core: 6 },
  xTaskCreateUniversal: { priority: 4, handle: 5, core: 6 },
  xTaskCreateWithCaps: { priority: 4, handle: 5 },
  xTaskCreatePinnedToCoreWithCaps: { priority: 4, handle: 5, core: 6 },
  xTaskCreateStatic: { priority: 4 },
  xTaskCreateStaticPinnedToCore: { priority: 4, core: 7 },
};
const isMaker = (name: string) => Object.hasOwn(makers, name);
const resourceKind = (name: string): FoundResourceKind | undefined => /^xSemaphoreCreate(Recursive)?Mutex/.test(name) ? "mutex"
  : /^[xv]SemaphoreCreate/.test(name) ? "semaphore" : /^xQueueCreate(?!Set)/.test(name) ? "queue" : /^xEventGroupCreate/.test(name) ? "events"
    : /^x(StreamBuffer|MessageBuffer|Ringbuffer)Create/.test(name) ? "stream" : /^xTimerCreate/.test(name) ? "timer" : undefined;
const givesTo = /^(xQueue(Send|Overwrite)|xSemaphoreGive|xEventGroupSetBits|x(StreamBuffer|MessageBuffer|Ringbuffer)Send|xTimer(Start|Reset|Stop|ChangePeriod))/;
const takesFrom = /^(xQueue(Receive|Peek)|xSemaphoreTake|xEventGroup(WaitBits|Sync)|x(StreamBuffer|MessageBuffer|Ringbuffer)Receive)/;
// Sleeping until a notification comes (…Take, …Wait) is no waking.
const wakesTask = /^[xv]Task(Generic)?Notify(?!StateClear|ValueClear|Wait)/;
const sleepsForNotify = /^(ulTask(Generic)?NotifyTake|xTask(Generic)?NotifyWait)/;
const pausing = /^([vx]TaskDelay(Until)?|delay|vTaskSuspend|vTaskDelete|taskYIELD|yield)$/;
const nothing = /^(NULL|nullptr|0)$/;

const children = (node: Node) => {
  const list: Node[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) list.push(child);
  return list;
};
export const textOf = (file: SourceText, span: Span) => file.text.slice(span.from, span.to);
export const lineAt = (text: string, position: number) => text.slice(0, position).split("\n").length;
const plain = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").replace(/\s+/g, " ").trim();
/** The variable an expression such as `&this->queue[2]` is about. */
const variable = (text: string) => /([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*\)*$/.exec(plain(text))?.[1];
const simple = (name: string) => name.split("::").at(-1)!;

/** Name in a declarator, with the class before it. */
export function declared(node: Node | null, text: string): string | undefined {
  if (!node) return undefined;
  if (["Identifier", "ScopedIdentifier", "FieldIdentifier"].includes(node.name)) return text.slice(node.from, node.to).replace(/\s+/g, "");
  return declared(children(node).find(child => /Declarator$|Identifier$/.test(child.name)) ?? null, text);
}
export const functionName = (node: Node, text: string) => declared(children(node).find(child => /Declarator$/.test(child.name)) ?? null, text);

export function argumentsOf(list: Node | null, file: SourceText): Arg[] {
  if (!list) return [];
  const found: Arg[] = [];
  let nodes: Node[] = [];
  const close = () => {
    const last = nodes.at(-1);
    if (last) found.push({ from: nodes[0].from, to: last.to, text: plain(file.text.slice(nodes[0].from, last.to)), node: nodes[0] });
    nodes = [];
  };
  for (const child of children(list)) {
    if (child.name === ",") close();
    else if (!["(", ")", "LineComment", "BlockComment"].includes(child.name)) nodes.push(child);
  }
  close();
  return found;
}

/** Names of the parameters of a function; "" for one without a name. */
export function parametersOf(node: Node, text: string): string[] {
  let found = children(node).find(child => /Declarator$/.test(child.name));
  while (found && found.name !== "FunctionDeclarator") found = children(found).find(child => /Declarator$/.test(child.name));
  const list = found?.getChild("ParameterList");
  return list ? children(list).filter(child => /ParameterDeclaration$/.test(child.name))
    .map(child => declared(children(child).findLast(part => /Declarator$|^Identifier$/.test(part.name)) ?? null, text) ?? "") : [];
}

/** Start of a function together with the comment right above it. */
function startOf(node: Node, text: string): number {
  let first = node;
  while (["LinkageSpecification", "TemplateDeclaration"].includes(first.parent?.name ?? "") && first.parent!.to === first.to) first = first.parent!;
  const lineStart = (position: number) => text.lastIndexOf("\n", position - 1) + 1;
  const startsLine = (position: number) => !text.slice(lineStart(position), position).trim();
  let start = first.from;
  for (let before = first.prevSibling; before && /Comment$/.test(before.name); before = before.prevSibling) {
    const gap = text.slice(before.to, start);
    // A comment behind other code, or with an empty line after it, belongs to something else.
    if (gap.trim() || gap.split("\n").length > 2 || !startsLine(before.from)) break;
    start = before.from;
  }
  return startsLine(start) ? lineStart(start) : start;
}

// Numbers

const fixed: Record<string, string> = {
  tskIDLE_PRIORITY: "0", configMAX_PRIORITIES: "25", tskNO_AFFINITY: "-1", PRO_CPU_NUM: "0", APP_CPU_NUM: "1",
  ARDUINO_RUNNING_CORE: "1", CONFIG_ARDUINO_RUNNING_CORE: "1", portTICK_PERIOD_MS: "1", portTICK_RATE_MS: "1",
};

/** Names of fixed numbers in one file: #define and const. */
export function constantsIn(text: string): Map<string, string> {
  const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ");
  const found = new Map<string, string>();
  for (const match of code.matchAll(/^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)[ \t]+([^\r\n]+)/gm)) found.set(match[1], match[2]);
  for (const match of code.matchAll(/\b(?:const|constexpr)\b[\w \t:]*?\b([A-Za-z_]\w*)\s*=\s*([^;,{}"]+);/g)) found.set(match[1], match[2]);
  return found;
}

/** Value of a simple calculation with whole numbers; undefined for anything else. */
export function calculate(text: string, look: (name: string) => string | undefined, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  const code = plain(text).replace(/\(\s*(?:const\s+)?(?:TickType_t|UBaseType_t|BaseType_t|uint\d+_t|int\d*(?:_t)?|unsigned(?: int| long)?|long|size_t)\s*\)/g, " ");
  const tokens = code.match(/0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?|[A-Za-z_]\w*|\S/g) ?? [];
  let at = 0;
  function factor(): number {
    const token = tokens[at++] ?? "";
    if (token === "-") return -factor();
    if (token === "+") return factor();
    if (token === "(") {
      const inner = sum();
      return tokens[at++] === ")" ? inner : NaN;
    }
    if (/^\d/.test(token)) {
      if (/^[uUlL]+$/.test(tokens[at] ?? "")) at++;
      return Number(token);
    }
    if (token === "pdMS_TO_TICKS") return tokens[at] === "(" ? factor() : NaN;
    const meaning = /^[A-Za-z_]/.test(token) ? look(token) : undefined;
    return meaning ? calculate(meaning, look, depth + 1) ?? NaN : NaN;
  }
  function product(): number {
    let value = factor();
    while (tokens[at] === "*" || tokens[at] === "/") value = tokens[at++] === "*" ? value * factor() : Math.trunc(value / factor());
    return value;
  }
  function sum(): number {
    let value = product();
    while (tokens[at] === "+" || tokens[at] === "-") value = tokens[at++] === "+" ? value + product() : value - product();
    return value;
  }
  const value = sum();
  return at === tokens.length && Number.isFinite(value) ? value : undefined;
}

// The scan

/** `arduino`: one tick of FreeRTOS is one millisecond there; ESP-IDF projects choose their own. */
export function scanRtos(sources: SourceText[], arduino = true): Found {
  if (!sources.some(source => source.text.includes("xTaskCreate"))) return nothingFound;
  const functions: Fn[] = [];
  const calls: Call[] = [];
  for (const file of sources) {
    cppLanguage.parser.parse(file.text).iterate({
      enter(ref) {
        if (ref.name === "FunctionDefinition") {
          const name = functionName(ref.node, file.text);
          if (name) functions.push({ name, file, from: ref.from, to: ref.to, start: startOf(ref.node, file.text), lambda: false, calls: [], node: ref.node });
        } else if (ref.name === "CallExpression" && ref.node.firstChild) {
          const name = simple(textOf(file, ref.node.firstChild).replace(/\s+/g, "").split(/->|\./).at(-1)!);
          calls.push({ name, node: ref.node, args: argumentsOf(ref.node.getChild("ArgumentList"), file), file });
        }
      },
    });
  }
  const created = calls.filter(call => isMaker(call.name) && call.args.length > makers[call.name].priority);
  if (!created.length) return nothingFound;
  for (const { args: [{ node }], file } of created) {
    if (node.name === "LambdaExpression") functions.push({ name: "", file, from: node.from, to: node.to, start: node.from, lambda: true, calls: [], node });
  }
  for (const call of calls) {
    // The innermost function around the call.
    call.owner = functions.filter(fn => fn.file === call.file && fn.from <= call.node.from && fn.to >= call.node.to).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0];
    call.owner?.calls.push(call);
  }
  for (const fn of functions) fn.calls.sort((a, b) => a.node.from - b.node.from);

  const constants = new Map(sources.map(source => [source, constantsIn(source.text)]));
  const look = (file: SourceText) => (name: string) => constants.get(file)!.get(name) ?? fixed[name] ?? [...constants.values()].find(map => map.has(name))?.get(name);
  const number = (arg: Arg | undefined, file: SourceText): FoundNumber | undefined => arg && {
    from: arg.from, to: arg.to, text: arg.text, value: calculate(arg.text, look(file)),
    editable: /^\d+$/.test(textOf(file, arg)) || ["tskNO_AFFINITY", "tskIDLE_PRIORITY"].includes(textOf(file, arg)),
  };
  /** In ESP-IDF a bare number of ticks says nothing about milliseconds. */
  const inMs = (text: string) => arduino || /pdMS_TO_TICKS|portTICK/.test(text);
  const named = (name: string) => functions.find(fn => fn.name === name);
  const calledFunction = (name: string) => functions.find(fn => !fn.lambda && simple(fn.name) === name);
  const taskFunction = ({ node, text }: Arg, file: SourceText): Fn | undefined => {
    if (node.name === "LambdaExpression") return functions.find(fn => fn.lambda && fn.file === file && fn.from === node.from);
    const name = /((?:[A-Za-z_]\w*\s*::\s*)*[A-Za-z_]\w*)\s*\)*$/.exec(text)?.[1].replace(/\s+/g, "");
    return name === undefined ? undefined : named(name) ?? calledFunction(simple(name));
  };
  /** Variable that takes the result of a call. */
  const target = (call: Call): string | undefined => {
    for (let node = call.node.parent; node && !/Statement$|Definition$|^ArgumentList$/.test(node.name); node = node.parent) {
      if (node.name === "AssignmentExpression" && node.firstChild) return variable(textOf(call.file, node.firstChild));
      if (node.name === "InitDeclarator") return declared(node, call.file.text);
    }
    return undefined;
  };

  const resources: FoundResource[] = [];
  for (const call of calls) {
    const kind = resourceKind(call.name);
    const name = call.name === "vSemaphoreCreateBinary" ? variable(call.args[0]?.text ?? "") : target(call);
    if (!kind || !name || resources.some(other => other.name === name)) continue;
    const details: string[] = [];
    const places = number(call.args[0], call.file)?.value;
    if (kind === "queue") {
      if (places !== undefined) details.push(places === 1 ? "1 Platz" : `${places} Plätze`);
      const type = /^sizeof\s*\(?\s*(.+?)\s*\)?$/.exec(call.args[1]?.text ?? "")?.[1];
      if (type) details.push(type);
    } else if (kind === "timer") {
      const ms = number(call.args[1], call.file)?.value;
      if (ms !== undefined && inMs(call.args[1].text)) details.push(`${/^(pdTRUE|true|1)$/.test(call.args[2]?.text ?? "") ? "alle" : "nach"} ${ms} ms`);
    }
    resources.push({ name, kind, detail: details.join(" · "), path: call.file.path, line: lineAt(call.file.text, call.node.from), gives: [], takes: [] });
  }
  const mutexes = new Set(resources.filter(resource => resource.kind === "mutex").map(resource => resource.name));

  /** Loops without end that belong to this function itself. */
  function endless(fn: Fn): Span[] {
    const found: Span[] = [];
    const visit = (node: Node) => {
      if (node.name === "LambdaExpression" && node.from !== fn.from) return;
      const head = plain(textOf(fn.file, node));
      if (node.name === "ForStatement" && /^for ?\( ?; ?; ?\)/.test(head) || node.name === "WhileStatement" && /^while ?\( ?(1|true|pdTRUE) ?\)/.test(head)
        || node.name === "DoStatement" && /while ?\( ?(1|true|pdTRUE) ?\) ?;?$/.test(head)) found.push(node);
      children(node).forEach(visit);
    };
    visit(fn.node);
    return found;
  }
  function rhythm(fn: Fn): { kind: FoundKind; period?: FoundNumber } {
    const loops = endless(fn);
    if (!loops.length) return { kind: "once" };
    const inside = fn.calls.filter(call => loops.some(loop => loop.from <= call.node.from && call.node.to <= loop.to));
    const until = inside.find(call => /^[vx]TaskDelayUntil$/.test(call.name));
    const pauses = inside.filter(call => /^(vTaskDelay|delay)$/.test(call.name));
    const waiting = inside.some(call => call.args.some(arg => /portMAX_DELAY/.test(arg.text))
      && (sleepsForNotify.test(call.name) || takesFrom.test(call.name) && !mutexes.has(variable(call.args[0].text) ?? "")));
    if (waiting && !until) return { kind: "event" };
    if (!until && !pauses.length) return { kind: "loop" };
    const pause = until ?? (pauses.length === 1 ? pauses[0] : undefined);
    const arg = pause?.args[until ? 1 : 0];
    const value = arg && calculate(arg.text, look(fn.file));
    if (!pause || !arg || value === undefined || pause.name !== "delay" && !inMs(arg.text)) return { kind: "cyclic" };
    const raw = textOf(fn.file, arg);
    const literal = /^(pdMS_TO_TICKS\s*\(\s*)?(\d+)(\s*\)|\s*\/\s*portTICK_(?:PERIOD|RATE)_MS)?$/.exec(raw);
    const from = arg.from + (literal?.[1]?.length ?? 0);
    return { kind: "cyclic", period: { from, to: from + (literal ? literal[2].length : raw.length), text: arg.text, value, editable: !!literal } };
  }

  /** What a task is made of, and the places in the code that lead there: the outermost is where the program asks for the task. */
  type Given = { arg: Arg; file: SourceText } | undefined;
  type Making = { places: Call[]; fn: Given; label: Given; stack: Given; priority: Given; handle: Given; core: Given; returned?: string };
  /** A helper such as `start(task, name)` makes one task for every place that calls it. */
  function makings(making: Making): Making[] {
    const { owner } = making.places[0];
    const parameters = owner && !owner.lambda ? parametersOf(owner.node, owner.file.text) : [];
    const position = (given: Given) => given ? parameters.indexOf(/^&?\s*(\w+)$/.exec(given.arg.text)?.[1] ?? " ") : -1;
    if (!owner || position(making.fn) < 0) return [making];
    const name = simple(owner.name);
    const sites = calls.filter(call => call.name === name && call.owner !== owner && calledFunction(call.name) === owner);
    if (!sites.length || making.places.length > 4) return [making];
    return sites.flatMap(site => {
      const pass = (given: Given): Given => {
        const at = position(given);
        return at < 0 ? given : site.args[at] && { arg: site.args[at], file: site.file };
      };
      return makings({ places: [site, ...making.places], fn: pass(making.fn), label: pass(making.label), stack: pass(making.stack), priority: pass(making.priority),
        handle: pass(making.handle), core: pass(making.core) });
    });
  }

  const ids = new Set<string>();
  const idOf = new Map<Call, string[]>();
  const makingsOf = created.flatMap(call => {
    const at = makers[call.name];
    const given = (index: number | undefined): Given => index !== undefined && call.args[index] ? { arg: call.args[index], file: call.file } : undefined;
    return makings({ places: [call], fn: given(0), label: given(1), stack: given(2), priority: given(at.priority), handle: given(at.handle), core: given(at.core),
      returned: at.handle === undefined ? target(call) : undefined });
  });
  const runs: { task: FoundTask; fn?: Fn }[] = makingsOf.sort(({ places: [a] }, { places: [b] }) => sources.indexOf(a.file) - sources.indexOf(b.file) || a.node.from - b.node.from).map(making => {
    const call = making.places[0];
    const { owner, file } = call;
    const fn = making.fn && taskFunction(making.fn.arg, making.fn.file);
    const label = /^"([^"]+)"$/.exec(making.label?.arg.text ?? "")?.[1] ?? (fn && !fn.lambda ? simple(fn.name) : variable(making.fn?.arg.text ?? "") ?? "Task");
    let id = label;
    for (let count = 2; ids.has(id); count++) id = `${label} (${count})`;
    ids.add(id);
    idOf.set(call, [...idOf.get(call) ?? [], id]);
    let many = false;
    for (const place of making.places) {
      const { owner } = place;
      if (!owner) continue;
      const forever = endless(owner);
      for (let node = place.node.parent; node && node.from > owner.from; node = node.parent) {
        many ||= /^(For|ForRange|While|Do)\w*Statement$/.test(node.name) && !forever.some(loop => loop.from === node!.from);
      }
    }
    // A task may also write its own handle down.
    const own = fn?.calls.find(inside => inside.name === "xTaskGetCurrentTaskHandle");
    const given = making.returned ?? variable(making.handle?.arg.text ?? "");
    const pointer = given && !nothing.test(given) ? given : own && target(own);
    // The settings change a number at its place in the file of the start; one in another file can only be read.
    const told = (what: Given) => {
      const read = number(what?.arg, what?.file ?? file);
      return read && { ...read, editable: read.editable && what?.file === file };
    };
    return { fn, task: {
      id, fn: fn?.name ?? "", path: file.path, line: lineAt(file.text, call.node.from), by: owner?.name ?? "", many,
      ...(pointer ? { handle: pointer } : {}),
      stack: told(making.stack), priority: told(making.priority), ...(making.core ? { core: told(making.core) } : {}),
      ...(fn ? { ...rhythm(fn), body: { path: fn.file.path, from: fn.start, to: fn.to, line: lineAt(fn.file.text, fn.from), lambda: fn.lambda } } : { kind: "loop" as const }),
    } };
  });
  const tasks = runs.map(run => run.task);

  // Which task reaches which function?
  const reach = (fn: Fn, seen = new Set<Fn>()): Set<Fn> => {
    if (seen.has(fn)) return seen;
    seen.add(fn);
    for (const call of fn.calls) {
      const next = calledFunction(call.name);
      if (next) reach(next, seen);
    }
    return seen;
  };
  const entry = named("app_main") ?? named("setup");
  const loop = arduino ? named("loop") : undefined;
  const roots = runs.flatMap(({ task, fn }) => fn ? [{ name: task.id, fns: reach(fn) }] : []);
  for (const fn of [entry, loop]) if (fn) roots.push({ name: `${fn.name}()`, fns: reach(fn) });
  const users = (fn: Fn | undefined) => {
    if (!fn) return [];
    const names = roots.filter(root => root.fns.has(fn)).map(root => root.name);
    return names.length || !fn.name ? names : [`${fn.name}()`];
  };
  const add = (list: string[], names: string[]) => { for (const name of names) if (!list.includes(name)) list.push(name); };
  const byHandle = (text: string | undefined) => {
    const name = text && variable(text);
    return name ? tasks.filter(task => task.handle === name).map(task => task.id) : [];
  };
  const wakes: Found["wakes"] = [];
  for (const call of calls) {
    const first = call.args[0]?.text;
    if (first === undefined) continue;
    const resource = resources.find(entry => entry.name === variable(first));
    if (resource && givesTo.test(call.name)) add(resource.gives, users(call.owner));
    if (resource && takesFrom.test(call.name)) add(resource.takes, users(call.owner));
    if (wakesTask.test(call.name)) for (const to of byHandle(first)) for (const from of users(call.owner)) {
      if (!wakes.some(wake => wake.from === from && wake.to === to)) wakes.push({ from, to });
    }
    if (call.name.startsWith("xTimerCreate") && call.args[4]) {
      const callback = variable(call.args[4].text);
      const timer = resources.find(entry => entry.kind === "timer" && entry.name === target(call));
      if (timer && callback) add(timer.takes, [`${callback}()`]);
    }
  }

  const flow: FoundStep[] = [];
  const walk = (fn: Fn, path: Fn[]) => {
    for (const call of fn.calls) {
      const place = { path: call.file.path, line: lineAt(call.file.text, call.node.from) };
      const first = call.args[0]?.text;
      const made = idOf.get(call);
      if (made) {
        const last = flow.at(-1);
        if (last?.kind === "start") add(last.tasks, made);
        else flow.push({ kind: "start", tasks: [...made], ...place });
        continue;
      }
      const meant = byHandle(first);
      if (/^vTask(Suspend|Delete)$/.test(call.name) && meant.length) flow.push({ kind: "stop", tasks: meant, ...place });
      else if (call.name === "vTaskResume" && meant.length) flow.push({ kind: "resume", tasks: meant, ...place });
      else if (/^(vTaskDelay|delay)$/.test(call.name) && first) {
        const ms = calculate(first, look(call.file));
        flow.push({ kind: "wait", text: ms !== undefined && (call.name === "delay" || inMs(first)) ? `${ms} ms` : first, ...place });
      } else if (takesFrom.test(call.name) && first) flow.push({ kind: "signal", text: variable(first) ?? first, ...place });
      else {
        const next = calledFunction(call.name);
        if (next && !path.includes(next) && path.length < 8) walk(next, [...path, next]);
      }
    }
  };
  if (entry) walk(entry, [entry]);
  // Waiting before the first or after the last task says nothing about their order.
  const marks = flow.flatMap((step, index) => "tasks" in step ? [index] : []);
  const order = marks.length ? flow.slice(marks[0], marks.at(-1)! + 1) : [];

  const warnings: string[] = [];
  for (const { task, fn } of runs) {
    if (!fn) { warnings.push(`Task «${task.id}»: Seine Funktion steht in keiner Datei dieses Programms.`); continue; }
    const reached = [...reach(fn)].flatMap(other => other.calls);
    if (task.kind === "loop" && !reached.some(call => pausing.test(call.name) || sleepsForNotify.test(call.name) || takesFrom.test(call.name))) warnings.push(`Task «${task.id}» macht nirgends eine Pause. Andere Tasks kommen dann kaum an die Reihe, und der Watchdog kann den ESP neu starten.`);
    const loops = /\b(while|for|do)\b/.test(plain(textOf(fn.file, fn)));
    if (task.kind === "once" && !loops && !reached.some(call => /^vTaskDelete/.test(call.name))) warnings.push(`Task «${task.id}» endet ohne vTaskDelete(NULL). Das bringt den ESP zum Absturz.`);
  }
  const loopEnds = loop?.calls.some(call => call.name === "vTaskDelete" && nothing.test(call.args[0]?.text ?? ""));
  return { tasks, resources, wakes, flow: order, entry: entry ? `${entry.name}()` : "", loop: !!loop && !loopEnds, warnings };
}

// Blocks

/** A piece of a file. `fn`: the function of a task; the rest is shared. All pieces in a row are the file again. */
export type Piece = { text: string; fn?: string; line: number };

export function splitFile(path: string, text: string, found: Found): Piece[] {
  const bodies = new Map<number, Span & { fn: string }>();
  for (const { body, fn } of found.tasks) if (body && !body.lambda && body.path === path) bodies.set(body.from, { from: body.from, to: body.to, fn });
  const pieces: Piece[] = [];
  let at = 0;
  const push = (to: number, fn?: string) => {
    if (to > at) pieces.push({ text: text.slice(at, to), line: lineAt(text, at), ...(fn ? { fn } : {}) });
    at = Math.max(at, to);
  };
  for (const { from, to, fn } of [...bodies.values()].sort((a, b) => a.from - b.from)) {
    if (from < at) continue;
    push(from);
    // The rest of the last line comes along when there is nothing more on it.
    const end = /^[ \t]*(\/\/[^\r\n]*)?(\r?\n|$)/.exec(text.slice(to));
    push(to + (end ? end[0].length : 0), fn);
  }
  push(text.length);
  return pieces;
}

/** Functions written out in this piece, for its title. */
export function functionsIn(text: string): string[] {
  const names: string[] = [];
  cppLanguage.parser.parse(text).iterate({
    enter(ref) {
      if (ref.name !== "FunctionDefinition") return true;
      const name = functionName(ref.node, text);
      if (name) names.push(name);
      return false;
    },
  });
  return names;
}

/** Puts another number into the code. */
export const changeNumber = (text: string, at: FoundNumber, value: string) => text.slice(0, at.from) + value + text.slice(at.to);

/** «2 Tasks, 1 Queue» */
export function summary(found: Found): string {
  const count = (kind: FoundResourceKind) => found.resources.filter(resource => resource.kind === kind).length;
  const parts: [string, string, number][] = [["Task", "Tasks", found.tasks.length], ["Queue", "Queues", count("queue")], ["Semaphor", "Semaphore", count("semaphore")],
    ["Mutex", "Mutexe", count("mutex")], ["Ereignisgruppe", "Ereignisgruppen", count("events")], ["Datenstrom", "Datenströme", count("stream")], ["Timer", "Timer", count("timer")]];
  return parts.filter(([, , amount]) => amount).map(([one, more, amount]) => `${amount} ${amount === 1 ? one : more}`).join(", ");
}
