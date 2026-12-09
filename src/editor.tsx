// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { completeAnyWord, completeFromList, snippetCompletion } from "@codemirror/autocomplete";
import { indentWithTab, redo, undo } from "@codemirror/commands";
import { cpp, cppLanguage } from "@codemirror/lang-cpp";
import { setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { codeHelp, formatDocument, type EditorHelp } from "./editor-help";

const arduinoCompletions = completeFromList([
  snippetCompletion("pinMode(${pin}, ${mode})", { label: "pinMode", type: "function", detail: "Arduino" }),
  snippetCompletion("digitalWrite(${pin}, ${value})", { label: "digitalWrite", type: "function", detail: "Arduino" }),
  snippetCompletion("digitalRead(${pin})", { label: "digitalRead", type: "function", detail: "Arduino" }),
  snippetCompletion("analogRead(${pin})", { label: "analogRead", type: "function", detail: "Arduino" }),
  snippetCompletion("delay(${ms})", { label: "delay", type: "function", detail: "Arduino" }),
  { label: "millis", type: "function", apply: "millis()" },
  ...["HIGH", "LOW", "INPUT", "INPUT_PULLUP", "OUTPUT", "LED_BUILTIN"].map(label => ({ label, type: "constant" })),
  ...["auto", "bool", "break", "class", "const", "constexpr", "continue", "double", "else", "enum",
    "float", "for", "if", "int", "namespace", "return", "static", "struct", "switch", "void", "while"].map(label => ({
    label, type: "keyword",
  })),
]);
const serialCompletions = completeFromList([
  snippetCompletion("begin(${baud})", { label: "begin", type: "method" }),
  snippetCompletion("print(${value})", { label: "print", type: "method" }),
  snippetCompletion("println(${value})", { label: "println", type: "method" }),
  { label: "available", type: "method", apply: "available()" },
  { label: "read", type: "method", apply: "read()" },
]);

/** Light editor colours; they follow the CSS variables of the light app theme. */
const lightTheme = [
  EditorView.theme({
    "&": { color: "var(--text)", backgroundColor: "var(--editor-bg)" },
    ".cm-content": { caretColor: "var(--accent)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "#cfe3ff" },
    ".cm-gutters": { backgroundColor: "var(--editor-bg)", color: "var(--text-faint)", border: "none" },
    ".cm-activeLine": { backgroundColor: "#f3f6fa" },
    ".cm-activeLineGutter": { backgroundColor: "#eaeff5", color: "var(--text)" },
    ".cm-tooltip": { backgroundColor: "var(--bg-2)", border: "1px solid var(--border)" },
  }, { dark: false }),
  syntaxHighlighting(HighlightStyle.define([
    { tag: tags.comment, color: "#6a737d", fontStyle: "italic" },
    { tag: [tags.keyword, tags.modifier, tags.controlKeyword], color: "#cf222e" },
    { tag: [tags.typeName, tags.standard(tags.typeName)], color: "#8250df" },
    { tag: [tags.string, tags.character], color: "#0a3069" },
    { tag: [tags.number, tags.bool, tags.null], color: "#0550ae" },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#6639ba" },
    { tag: [tags.processingInstruction, tags.macroName], color: "#953800" },
    { tag: tags.definition(tags.variableName), color: "#24292f" },
    { tag: tags.operator, color: "#57606a" },
  ])),
];

export type EditorActions = {
  replace: (source: string) => void;
  undo: () => void;
  redo: () => void;
  jump: (row: number, column: number) => void;
  /** Puts the code in order; nothing happens without code help. */
  format: () => void;
};

// Shared by all editors, so the state of a closed tab still fits when it opens again.
const editable = new Compartment();
const look = new Compartment();
const wiring = new Compartment();
const helping = new Compartment();
/** Undo history and cursor of files that were open before, by path. */
const states = new Map<string, EditorState>();

/** Forgets the undo history of closed files. */
export function forgetEditorStates(paths: string[]) {
  for (const path of paths) states.delete(path);
}

/** Suggestions without code help: the most common names and the words of the file. */
const simpleHelp = [
  cppLanguage.data.of({
    autocomplete: (context: Parameters<typeof arduinoCompletions>[0]) => {
      const line = context.state.doc.lineAt(context.pos);
      if (/\bSerial\.[A-Za-z_]*$/.test(context.state.sliceDoc(line.from, context.pos))) {
        return serialCompletions(context);
      }
      return arduinoCompletions(context);
    },
  }),
  cppLanguage.data.of({ autocomplete: completeAnyWord }),
];

export function CodeEditor({
  path, initial, readOnly, change, save, actions, help, dark = true,
}: {
  /** The editor is mounted anew for every file. */
  path: string;
  initial: string;
  dark?: boolean;
  readOnly: boolean;
  change: (source: string) => void;
  save: () => void;
  actions: Ref<EditorActions>;
  /** Code help, once it runs. */
  help?: EditorHelp;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const start = useRef(initial);
  const handlers = useRef({ change, save });
  const startDark = useRef(dark);
  const helper = useRef(help);
  handlers.current = { change, save };
  helper.current = help;

  useEffect(() => {
    if (!host.current) return;
    const wired = [
      keymap.of([{ key: "Mod-s", run: () => { handlers.current.save(); return true; } }]),
      EditorView.updateListener.of(update => {
        if (update.docChanged) handlers.current.change(update.state.sliceDoc());
      }),
    ];
    const kept = states.get(path);
    const state = kept?.sliceDoc() === start.current
      ? kept.update({ effects: [wiring.reconfigure(wired), helping.reconfigure(simpleHelp), look.reconfigure(startDark.current ? oneDark : lightTheme)] }).state
      : EditorState.create({
        doc: start.current,
        extensions: [
          wiring.of(wired),
          basicSetup,
          cpp(),
          look.of(startDark.current ? oneDark : lightTheme),
          helping.of(simpleHelp),
          EditorState.lineSeparator.of(start.current.includes("\r\n") ? "\r\n" : "\n"),
          EditorView.contentAttributes.of({ "aria-label": "Arduino-C++-Editor" }),
          editable.of(EditorState.readOnly.of(false)),
          keymap.of([indentWithTab]),
        ],
      });
    const editor = new EditorView({ parent: host.current, state });
    view.current = editor;
    if (kept) editor.dispatch(setDiagnostics(editor.state, []));
    return () => {
      states.set(path, editor.state);
      editor.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: editable.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  useEffect(() => {
    view.current?.dispatch({ effects: look.reconfigure(dark ? oneDark : lightTheme) });
  }, [dark]);

  // Another clangd or other rules for this sketch; what the window does meanwhile is looked up when needed.
  useEffect(() => {
    const editor = view.current;
    if (!editor || !help) return;
    const current = (): EditorHelp => helper.current ?? help;
    editor.dispatch({ effects: helping.reconfigure(codeHelp(path, { help: help.help, quiet: help.quiet,
      open: place => current().open(place), edit: edits => current().edit(edits), say: text => current().say(text) })) });
    return () => {
      if (view.current !== editor) return;
      editor.dispatch({ effects: helping.reconfigure(simpleHelp) });
      editor.dispatch(setDiagnostics(editor.state, []));
    };
  }, [help?.help, help?.quiet]);

  useImperativeHandle(actions, () => ({
    replace: (source) => {
      const editor = view.current;
      if (editor) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: source } });
    },
    undo: () => { if (view.current) { undo(view.current); view.current.focus(); } },
    redo: () => { if (view.current) { redo(view.current); view.current.focus(); } },
    jump(row, column) {
      const editor = view.current;
      if (!editor || row < 1 || row > editor.state.doc.lines) return;
      const line = editor.state.doc.line(row);
      const anchor = Math.min(line.to, line.from + Math.max(column - 1, 0));
      editor.dispatch({ selection: { anchor }, scrollIntoView: true });
      editor.focus();
    },
    format: () => {
      const editor = view.current, using = helper.current;
      if (editor && using) void formatDocument(editor, path, using).catch(reason => using.say(String(reason)));
    },
  }), []);
  return <div ref={host} className="code-editor" />;
}
