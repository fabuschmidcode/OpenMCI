// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Brings the code help (lsp.ts) into the editor.
import { snippet, type Completion as Option, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { cppLanguage } from "@codemirror/lang-cpp";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import type { EditorState, Extension, Text } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, showDialog, ViewPlugin } from "@codemirror/view";
import { t } from "./i18n";
import { editorSnippet, fileKey, type CodeHelp, type FileEdits, type LspDiagnostic, type Place, type Position, type TextEdit } from "./lsp";

export type EditorHelp = {
  help: CodeHelp;
  /** Suggestions only: in a sketch of several `.ino` files clangd cannot see all of them at once. */
  quiet: boolean;
  /** Goes to a place in another file. */
  open(place: Place): void;
  /** Changes other files; false if that is not possible. */
  edit(edits: FileEdits): boolean;
  say(text: string): void;
};

const positionAt = (doc: Text, offset: number): Position => {
  const line = doc.lineAt(offset);
  return { line: line.number - 1, character: offset - line.from };
};
const offsetIn = (doc: Text, { line, character }: Position) => {
  const found = doc.line(Math.min(Math.max(line, 0) + 1, doc.lines));
  return Math.min(found.from + character, found.to);
};
const changesOf = (doc: Text, edits: TextEdit[]) =>
  edits.map(({ range, newText }) => ({ from: offsetIn(doc, range.start), to: offsetIn(doc, range.end), insert: newText }));
/** Line breaks are always one character here, whatever the file uses. */
const textOf = (state: EditorState) => state.doc.toString();

const types: Record<number, string> = { 2: "method", 3: "function", 4: "class", 5: "property", 6: "variable", 7: "class", 8: "interface", 9: "namespace",
  10: "property", 13: "enum", 14: "keyword", 20: "constant", 21: "constant", 22: "class", 25: "type" };

async function suggest(help: CodeHelp, path: string, context: CompletionContext): Promise<CompletionResult | null> {
  const before = context.state.sliceDoc(Math.max(0, context.state.doc.lineAt(context.pos).from), context.pos);
  if (!context.explicit && !/(?:[A-Za-z_]\w*|\.|->|::|^\s*#\s*include\s*[<"][^>"]*)$/.test(before)) return null;
  const answer = await help.complete(path, textOf(context.state), positionAt(context.state.doc, context.pos));
  if (context.aborted || !answer.items.length) return null;
  const from = offsetIn(context.state.doc, answer.items[0].from);
  const options = answer.items.filter(item => offsetIn(context.state.doc, item.from) === from).map((item, index): Option => ({
    label: item.label, type: types[item.kind] ?? "text", detail: item.detail || undefined,
    info: item.documentation || undefined, boost: Math.max(-99, 60 - index),
    apply: item.snippet ? snippet(editorSnippet(item.insert)) : item.insert,
  }));
  return { from, options, validFor: answer.complete ? /^[\w./]*$/ : undefined };
}

function marks(state: EditorState, found: LspDiagnostic[]): Diagnostic[] {
  return found.map(entry => {
    const from = offsetIn(state.doc, entry.range.start);
    return { from, to: Math.max(offsetIn(state.doc, entry.range.end), Math.min(from + 1, state.doc.length)), message: entry.message,
      severity: entry.severity === 1 || entry.severity === undefined ? "error" as const : entry.severity === 2 ? "warning" as const : "info" as const };
  }).sort((left, right) => left.from - right.from);
}

/** Puts the program in order; the cursor keeps its place. */
export async function formatDocument(view: EditorView, path: string, { help, say }: EditorHelp) {
  const before = view.state.doc;
  const edits = await help.format(path, before.toString());
  if (view.state.readOnly || view.state.doc !== before) return;
  if (edits.length) view.dispatch({ changes: changesOf(before, edits), scrollIntoView: true, userEvent: "format" });
  say(edits.length ? t("Code geordnet") : t("Der Code ist schon geordnet"));
}

async function goToDefinition(view: EditorView, path: string, offset: number, { help, open, say }: EditorHelp) {
  const place = await help.definition(path, textOf(view.state), positionAt(view.state.doc, offset));
  if (!place) return say(t("Dafür ist keine Definition bekannt"));
  if (fileKey(place.path) !== fileKey(path)) return open(place);
  view.dispatch({ selection: { anchor: offsetIn(view.state.doc, place) }, effects: EditorView.scrollIntoView(offsetIn(view.state.doc, place), { y: "center" }) });
  view.focus();
}

async function renameSymbol(view: EditorView, path: string, { help, edit, say }: EditorHelp) {
  const word = view.state.wordAt(view.state.selection.main.head);
  if (!word || view.state.readOnly) return;
  const form = await showDialog(view, { label: t("Neuer Name"), input: { type: "text", name: "name", value: view.state.sliceDoc(word.from, word.to) }, focus: true, submitLabel: t("Umbenennen"), top: true }).result;
  const name = (form?.elements.namedItem("name") as HTMLInputElement | null)?.value.trim();
  view.focus();
  if (!name || name === view.state.sliceDoc(word.from, word.to)) return;
  if (!/^[A-Za-z_]\w*$/.test(name)) return say(t("Ein Name besteht aus Buchstaben, Ziffern und _ und beginnt nicht mit einer Ziffer"));
  const before = view.state.doc;
  const edits = await help.rename(path, before.toString(), positionAt(before, word.from), name);
  if (view.state.doc !== before) return;
  const own = [...edits].find(([file]) => fileKey(file) === fileKey(path))?.[1] ?? [];
  const others: FileEdits = new Map([...edits].filter(([file]) => fileKey(file) !== fileKey(path)));
  if (!own.length) return say(t("Das lässt sich nicht umbenennen"));
  if (others.size && !edit(others)) return say(t("Der Name kommt auch in Dateien vor, die nicht offen sind. Öffne sie zuerst."));
  view.dispatch({ changes: changesOf(before, own), userEvent: "rename" });
  say(`${t("Umbenannt in")} ${name}`);
}

/** The changes of the server applied to a text that is not shown in an editor. */
export function applyEdits(source: string, edits: TextEdit[], offsetAt: (source: string, position: Position) => number) {
  const ends = source.includes("\r\n");
  const clean = source.replaceAll("\r\n", "\n");
  const changed = edits.map(edit => ({ from: offsetAt(clean, edit.range.start), to: offsetAt(clean, edit.range.end), text: edit.newText }))
    .sort((left, right) => right.from - left.from)
    .reduce((text, { from, to, text: inserted }) => text.slice(0, from) + inserted + text.slice(to), clean);
  return ends ? changed.replaceAll("\n", "\r\n") : changed;
}

export function codeHelp(path: string, editorHelp: EditorHelp): Extension {
  const { help, quiet, say } = editorHelp;
  const failed = (reason: unknown) => say(String(reason instanceof Error ? reason.message : reason));
  return [
    cppLanguage.data.of({ autocomplete: (context: CompletionContext) => suggest(help, path, context).catch(() => null) }),
    lintGutter(),
    ViewPlugin.define(view => {
      let timer = 0, gone = false;
      const sync = () => help.sync(path, textOf(view.state));
      sync();
      const stop = help.watch(path, found => setTimeout(() => {
        if (!gone) view.dispatch(setDiagnostics(view.state, quiet ? [] : marks(view.state, found)));
      }));
      return {
        update(update) {
          if (!update.docChanged) return;
          clearTimeout(timer);
          timer = window.setTimeout(sync, 300);
        },
        destroy() {
          gone = true;
          clearTimeout(timer);
          stop();
        },
      };
    }),
    hoverTooltip(async (view, offset) => {
      const word = view.state.wordAt(offset);
      if (!word) return null;
      const found = await help.hover(path, textOf(view.state), positionAt(view.state.doc, offset)).catch(() => undefined);
      if (!found?.text || word.to > view.state.doc.length) return null;
      return { pos: word.from, end: word.to, above: true, create() {
        const dom = document.createElement("div");
        dom.className = "cm-explain";
        dom.textContent = found.text;
        return { dom };
      } };
    }, { hoverTime: 450 }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!event.ctrlKey || event.button !== 0) return false;
        const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (offset === null) return false;
        void goToDefinition(view, path, offset, editorHelp).catch(failed);
        return true;
      },
    }),
    keymap.of([
      { key: "F12", run: view => { void goToDefinition(view, path, view.state.selection.main.head, editorHelp).catch(failed); return true; } },
      { key: "F2", run: view => { void renameSymbol(view, path, editorHelp).catch(failed); return true; } },
      { key: "Shift-Alt-f", run: view => { void formatDocument(view, path, editorHelp).catch(failed); return true; } },
    ]),
  ];
}
