// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// The parts of the Language Server Protocol the editor needs. No browser and no Tauri in here.

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };
export type TextEdit = { range: Range; newText: string };
export type LspDiagnostic = { range: Range; severity?: number; message: string; code?: string | number };

/** Address of a Windows file as clangd writes it, and back. */
export const uriOf = (path: string) => `file:///${path.replaceAll("\\", "/").split("/").map(part => encodeURIComponent(part).replace("%3A", ":")).join("/")}`;
export function pathOf(uri: string) {
  try {
    return decodeURIComponent(uri.replace(/^file:\/\/\//, "")).replaceAll("/", "\\");
  } catch {
    return uri;
  }
}
/** The same for every way to write one file. */
export const fileKey = (path: string) => path.replaceAll("\\", "/").toLowerCase();

/** Overwrites comments, texts and preprocessor lines with blanks; every character keeps its place. */
export function blankOut(source: string) {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|(?<!\d)'(?:\\[\s\S]|[^'\\\n])*'?|^[ \t]*#(?:\\\r?\n|[^\n])*/gm, text => text.replace(/[^\n]/g, " "));
}

const notAFunction = /\b(?:else|return|struct|class|enum|union|namespace|if|while|for|switch|template|typedef|using|operator)\b/;

/**
 * Arduino lets a sketch call functions before they are written. clangd does not know that, so it
 * gets their declarations, all on one line so that no line number changes.
 */
export function declarations(source: string): { text: string; at: number } {
  const clean = blankOut(source);
  let depth = 0, at = -1, text = "", start = 0;
  for (let index = 0; index < clean.length; index++) {
    const character = clean[index];
    if (character === "{") {
      if (depth === 0) {
        const head = clean.slice(start, index).trim();
        const match = /^([A-Za-z_][\w\s*&:<>,]*?[\s*&])([A-Za-z_]\w*)\s*\(([^(){}=]*)\)$/.exec(head);
        if (match && !notAFunction.test(head)) {
          if (at < 0) at = start + clean.slice(start).search(/\S/);
          if (!/^(?:setup|loop)$/.test(match[2])) text += `${head.replace(/\s+/g, " ")};`;
        }
      }
      depth++;
    } else if (character === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0) start = index + 1;
    } else if (character === ";" && depth === 0) start = index + 1;
  }
  // Only at the beginning of a line: there nothing else moves.
  if (at > 0 && source[at - 1] !== "\n") at = -1;
  return at < 0 || !text ? { text: "", at: 0 } : { text: `${text} `, at };
}

/** A file as clangd sees it, with the positions in both directions. */
export class ServerText {
  readonly source: string;
  readonly text: string;
  private readonly line: number;
  private readonly width: number;
  constructor(source: string, sketch: boolean) {
    this.source = source;
    const { text, at } = sketch ? declarations(source) : { text: "", at: 0 };
    this.text = source.slice(0, at) + text + source.slice(at);
    this.width = text.length;
    this.line = this.width ? source.slice(0, at).split("\n").length - 1 : -1;
  }
  toServer({ line, character }: Position): Position {
    return { line, character: line === this.line ? character + this.width : character };
  }
  /** Nothing for places inside the added declarations. */
  fromServer({ line, character }: Position): Position | undefined {
    if (line !== this.line) return { line, character };
    return character < this.width ? undefined : { line, character: character - this.width };
  }
  range({ start, end }: Range): Range | undefined {
    const from = this.fromServer(start), to = this.fromServer(end);
    return from && to ? { start: from, end: to } : undefined;
  }
}

export function offsetAt(source: string, { line, character }: Position) {
  let start = 0;
  for (let index = 0; index < line; index++) {
    const next = source.indexOf("\n", start);
    if (next < 0) return source.length;
    start = next + 1;
  }
  const end = source.indexOf("\n", start);
  return Math.min(start + character, end < 0 ? source.length : end);
}

/** Turns the snippet of the server into one of the editor: the last place to write comes last, and no braces inside names. */
export function editorSnippet(text: string) {
  return text.replace(/\$\{(\d+)(?::((?:\\.|[^}\\])*))?\}|\$(\d+)/g, (_, place, name = "", short) => {
    const number = Number(place ?? short) || 99;
    return `\${${number}:${name.replace(/\\(.)/g, "$1").replace(/[{}]/g, "")}}`;
  });
}

/** The messages of one running clangd. */
export class LspClient {
  private next = 0;
  private waiting = new Map<number, { resolve(value: unknown): void; reject(reason: unknown): void }>();
  private listeners = new Map<string, (params: any) => void>();
  private readonly post: (message: string) => void;
  constructor(post: (message: string) => void) {
    this.post = post;
  }

  request<T>(method: string, params: unknown): Promise<T> {
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.post(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }
  notify(method: string, params: unknown) {
    this.post(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }
  on(method: string, listener: (params: any) => void) {
    this.listeners.set(method, listener);
  }
  receive(text: string) {
    const message = JSON.parse(text);
    if (message.method === undefined) {
      const waiting = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) waiting?.reject(new Error(message.error.message));
      else waiting?.resolve(message.result);
    } else if (message.id !== undefined) {
      // The server asks for something the editor does not offer.
      this.post(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: null }));
    } else this.listeners.get(message.method)?.(message.params);
  }
  /** clangd has ended: nobody waits any longer. */
  close() {
    for (const { reject } of this.waiting.values()) reject(new Error("Die Schreibhilfe läuft nicht mehr."));
    this.waiting.clear();
  }
}

export type Completion = { label: string; kind: number; detail: string; documentation: string; insert: string; snippet: boolean; from: Position };
export type Place = { path: string } & Position;
/** Changes per file, keyed by path. */
export type FileEdits = Map<string, TextEdit[]>;

const plain = (value: unknown): string => typeof value === "string" ? value
  : Array.isArray(value) ? value.map(plain).join("\n") : String((value as { value?: string } | undefined)?.value ?? "");

/** Code help for the open files of one program. */
export class CodeHelp {
  readonly client: LspClient;
  private docs = new Map<string, { path: string; text: ServerText; version: number }>();
  private found = new Map<string, LspDiagnostic[]>();
  private watchers = new Map<string, Set<(found: LspDiagnostic[]) => void>>();

  constructor(post: (message: string) => void) {
    this.client = new LspClient(post);
    this.client.on("textDocument/publishDiagnostics", params => this.publish(params));
  }

  async start() {
    await this.client.request("initialize", {
      processId: null, rootUri: null,
      capabilities: {
        general: { positionEncodings: ["utf-16"] },
        textDocument: {
          completion: { completionItem: { snippetSupport: true, documentationFormat: ["plaintext"] } },
          hover: { contentFormat: ["plaintext"] },
        },
      },
    });
    this.client.notify("initialized", {});
  }

  /** Tells clangd the text of a file; true if it was not known yet. */
  sync(path: string, source: string) {
    const doc = this.docs.get(fileKey(path));
    const clean = source.replaceAll("\r\n", "\n");
    if (doc?.text.source === clean) return false;
    const text = new ServerText(clean, /\.ino$/i.test(path));
    const version = (doc?.version ?? 0) + 1;
    this.docs.set(fileKey(path), { path, text, version });
    if (doc) this.client.notify("textDocument/didChange", { textDocument: { uri: uriOf(path), version }, contentChanges: [{ text: text.text }] });
    else this.client.notify("textDocument/didOpen", { textDocument: { uri: uriOf(path), languageId: /\.c$/i.test(path) ? "c" : "cpp", version, text: text.text } });
    return true;
  }

  /** Reports the errors of a file, now and whenever they change. Returns how to stop that. */
  watch(path: string, watcher: (found: LspDiagnostic[]) => void) {
    const key = fileKey(path);
    const watchers = this.watchers.get(key) ?? new Set();
    this.watchers.set(key, watchers.add(watcher));
    const found = this.found.get(key);
    if (found) watcher(found);
    return () => { watchers.delete(watcher); };
  }

  private publish({ uri, version, diagnostics }: { uri: string; version?: number; diagnostics: LspDiagnostic[] }) {
    const key = fileKey(pathOf(uri));
    const doc = this.docs.get(key);
    // An answer to an older text: the one to the newer text follows.
    if (!doc || (version !== undefined && version !== doc.version)) return;
    const found = diagnostics.flatMap(entry => {
      const range = doc.text.range(entry.range);
      return range ? [{ ...entry, range }] : [];
    });
    this.found.set(key, found);
    this.watchers.get(key)?.forEach(watcher => watcher(found));
  }

  /** A library is missing that may be installed by now. */
  get missesFile() {
    return [...this.found.values()].some(found => found.some(entry => /file not found/.test(entry.message)));
  }

  private at(path: string, source: string, position: Position) {
    this.sync(path, source);
    return { textDocument: { uri: uriOf(path) }, position: this.docs.get(fileKey(path))!.text.toServer(position) };
  }

  async complete(path: string, source: string, position: Position): Promise<{ complete: boolean; items: Completion[] }> {
    const answer = await this.client.request<any>("textDocument/completion", this.at(path, source, position));
    const text = this.docs.get(fileKey(path))!.text;
    const items = (Array.isArray(answer) ? answer : answer?.items ?? []).flatMap((item: any): Completion[] => {
      const from = item.textEdit ? text.fromServer(item.textEdit.range.start) : position;
      return from ? [{ label: item.label.replace(/^[\s•]+/, ""), kind: item.kind ?? 0, detail: item.detail ?? "", documentation: plain(item.documentation),
        insert: item.textEdit?.newText ?? item.insertText ?? item.label.trim(), snippet: item.insertTextFormat === 2, from }] : [];
    });
    return { complete: !answer?.isIncomplete, items };
  }

  /** Explains what is written at a place. */
  async hover(path: string, source: string, position: Position): Promise<{ text: string; range?: Range } | undefined> {
    const answer = await this.client.request<any>("textDocument/hover", this.at(path, source, position));
    if (!answer) return undefined;
    const range = answer.range && this.docs.get(fileKey(path))!.text.range(answer.range);
    return { text: plain(answer.contents).trim(), range };
  }

  async definition(path: string, source: string, position: Position): Promise<Place | undefined> {
    const answer = await this.client.request<any>("textDocument/definition", this.at(path, source, position));
    const places: { uri: string; range: Range }[] = (Array.isArray(answer) ? answer : answer ? [answer] : []);
    for (const { uri, range } of places) {
      const doc = this.docs.get(fileKey(pathOf(uri)));
      const start = doc ? doc.text.fromServer(range.start) : range.start;
      if (start) return { path: doc?.path ?? pathOf(uri), ...start };
    }
    return undefined;
  }

  async rename(path: string, source: string, position: Position, newName: string): Promise<FileEdits> {
    const answer = await this.client.request<any>("textDocument/rename", { ...this.at(path, source, position), newName });
    const edits: FileEdits = new Map();
    for (const [uri, changes] of Object.entries<TextEdit[]>(answer?.changes ?? {})) {
      const doc = this.docs.get(fileKey(pathOf(uri)));
      const mapped = changes.flatMap(change => {
        const range = doc ? doc.text.range(change.range) : change.range;
        return range ? [{ ...change, range }] : [];
      });
      if (mapped.length) edits.set(doc?.path ?? pathOf(uri), mapped);
    }
    return edits;
  }

  /** The changes that put a file in order: indentation, blanks, line breaks. */
  async format(path: string, source: string): Promise<TextEdit[]> {
    this.sync(path, source);
    const doc = this.docs.get(fileKey(path))!;
    // Without the added declarations, otherwise they would be put in order as well.
    const change = (text: string) => this.client.notify("textDocument/didChange",
      { textDocument: { uri: uriOf(path), version: ++doc.version }, contentChanges: [{ text }], wantDiagnostics: false });
    change(doc.text.source);
    const answer = this.client.request<TextEdit[] | null>("textDocument/formatting",
      { textDocument: { uri: uriOf(path) }, options: { tabSize: 2, insertSpaces: true } });
    change(doc.text.text);
    return await answer ?? [];
  }
}
