// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { CodeHelp, declarations, editorSnippet, offsetAt, pathOf, ServerText, uriOf } from "../src/lsp.ts";

test("Dateiadressen bleiben in beide Richtungen gleich", () => {
  const path = "S:\\05 Projekte\\Größe #1\\a.ino";
  assert.equal(uriOf(path), "file:///S:/05%20Projekte/Gr%C3%B6%C3%9Fe%20%231/a.ino");
  assert.equal(pathOf(uriOf(path)), path);
  assert.equal(pathOf("file:///%zz"), "file:///%zz");
});

test("Funktionen werden vor der ersten bekannt gemacht", () => {
  const source = "// int kommentar() {\n#include <A.h>\nstruct Wert { int a; };\nint x = 1'000;\n\nvoid setup() {\n  if (x) { hilf(1); }\n}\nvoid loop() {}\nint hilf(int a) { return a; }\nvoid Klasse::bar() {}\nint vorgabe(int a = 3) { return a; }\ntemplate <class T> T t(T a) { return a; }\n";
  const { text, at } = declarations(source);
  assert.equal(text, "int hilf(int a); ");
  assert.equal(source.slice(at, at + 12), "void setup()");
  assert.deepEqual(declarations("void setup() {\n}\nvoid loop() {\n}\n"), { text: "", at: 0 });
  assert.deepEqual(declarations(""), { text: "", at: 0 });
});

test("Stellen werden um die eingefügten Namen verschoben und zurück", () => {
  const text = new ServerText("int a;\nvoid setup() { hilf(); }\nvoid loop() {}\nvoid hilf() {}\n", true);
  const width = "void hilf(); ".length;
  assert.equal(text.text.split("\n")[1], "void hilf(); void setup() { hilf(); }");
  assert.deepEqual(text.toServer({ line: 1, character: 15 }), { line: 1, character: 15 + width });
  assert.deepEqual(text.fromServer({ line: 1, character: 15 + width }), { line: 1, character: 15 });
  assert.equal(text.fromServer({ line: 1, character: 3 }), undefined);
  assert.deepEqual(text.toServer({ line: 0, character: 4 }), { line: 0, character: 4 });
  assert.equal(new ServerText("void a() {}\nvoid b() {}\n", false).text, "void a() {}\nvoid b() {}\n");
});

test("rechnet Stellen in Zeichen um", () => {
  const source = "eins\nzwei\n";
  assert.equal(offsetAt(source, { line: 1, character: 2 }), 7);
  assert.equal(offsetAt(source, { line: 1, character: 99 }), 9);
  assert.equal(offsetAt(source, { line: 9, character: 0 }), source.length);
});

test("Vorlagen des Servers passen zum Editor", () => {
  assert.equal(editorSnippet("delay(${1:uint32_t ms})$0"), "delay(${1:uint32_t ms})${99:}");
  assert.equal(editorSnippet("f(${1:int a = {\\}})"), "f(${1:int a = })");
  assert.equal(editorSnippet("millis()"), "millis()");
});

/** A clangd that answers what the test says. */
function server(answers) {
  const sent = [];
  const help = new CodeHelp(text => {
    const message = JSON.parse(text);
    sent.push(message);
    if (message.id !== undefined) queueMicrotask(() => help.client.receive(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answers[message.method] ?? null })));
  });
  return { help, sent };
}
const path = "C:\\p\\a.ino", uri = uriOf(path);

test("schickt nur geänderten Text und meldet passende Fehler", async () => {
  const { help, sent } = server({});
  await help.start();
  assert.equal(help.sync(path, "int a;\r\n"), true);
  assert.equal(help.sync(path, "int a;\n"), false);
  assert.equal(help.sync(path, "int b;\n"), true);
  assert.deepEqual(sent.map(message => message.method), ["initialize", "initialized", "textDocument/didOpen", "textDocument/didChange"]);
  const seen = [];
  const stop = help.watch(path, found => seen.push(found.map(entry => entry.message)));
  const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } };
  const publish = (version, message) => help.client.receive(JSON.stringify({ method: "textDocument/publishDiagnostics", params: { uri, version, diagnostics: [{ range, message }] } }));
  publish(1, "alt");
  publish(2, "'x.h' file not found");
  stop();
  publish(2, "später");
  assert.deepEqual(seen, [["'x.h' file not found"]]);
  assert.equal(help.missesFile, false);
});

test("liest Vorschläge, Erklärungen und Änderungen", async () => {
  const source = "void setup() { hilf(); }\nvoid hilf() {}\n";
  const width = "void hilf(); ".length;
  const range = (line, from, to) => ({ start: { line, character: from }, end: { line, character: to } });
  const { help } = server({
    "textDocument/completion": { isIncomplete: true, items: [{ label: "•hilf()", kind: 3, textEdit: { range: range(0, 15 + width, 17 + width), newText: "hilf()" } }] },
    "textDocument/hover": { contents: { kind: "plaintext", value: "function hilf\n" }, range: range(0, 15 + width, 19 + width) },
    "textDocument/definition": [{ uri, range: range(0, 5, 9) }, { uri, range: range(1, 5, 9) }],
    "textDocument/rename": { changes: { [uri]: [{ range: range(0, 5, 9), newText: "neu" }, { range: range(0, 15 + width, 19 + width), newText: "neu" }] } },
    "textDocument/formatting": [{ range: range(1, 0, 0), newText: "\n" }],
  });
  await help.start();
  const at = { line: 0, character: 17 };
  const completed = await help.complete(path, source, at);
  assert.equal(completed.complete, false);
  assert.deepEqual(completed.items[0], { label: "hilf()", kind: 3, detail: "", documentation: "", insert: "hilf()", snippet: false, from: { line: 0, character: 15 } });
  assert.deepEqual(await help.hover(path, source, at), { text: "function hilf", range: range(0, 15, 19) });
  assert.deepEqual(await help.definition(path, source, at), { path, line: 1, character: 5 });
  assert.deepEqual([...await help.rename(path, source, at, "neu")], [[path, [{ range: range(0, 15, 19), newText: "neu" }]]]);
  assert.equal((await help.format(path, source)).length, 1);
});

test("Fragen ohne Antwort werden beendet", async () => {
  const help = new CodeHelp(() => {});
  const waiting = help.start();
  help.client.close();
  await assert.rejects(waiting, /läuft nicht mehr/);
});
