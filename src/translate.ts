// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// OpenMCI speaks German. In English every text on the screen goes through a table before it is seen, so pages
// and messages of the Rust part need no change of their own. What the table does not know stays German.

import { english as frame } from "./i18n.ts";

export type Table = Record<string, string>;

const squeeze = (text: string) => text.replace(/\s+/g, " ").trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Looks a text up, also one with changing parts such as «{} geöffnet». */
export function translator(table: Table): (text: string) => string {
  const exact = new Map(Object.entries(table));
  const patterns = Object.keys(table).filter(key => key.includes("{}")).map(key => {
    const pieces = key.split("{}");
    return {
      key, pieces,
      longest: pieces.reduce((a, b) => b.length > a.length ? b : a),
      fixed: key.length - 2 * (pieces.length - 1),
      test: new RegExp(`^${pieces.map(escape).join("([\\s\\S]+?)")}$`),
    };
  }).sort((a, b) => b.fixed - a.fixed);
  const known = new Map<string, string>();

  function look(text: string): string {
    const found = exact.get(text);
    if (found !== undefined) return found;
    for (const { key, pieces, longest, test } of patterns) {
      const match = text.includes(longest) && test.exec(text);
      if (!match) continue;
      // Names between « and » are the user's own.
      const parts = match.slice(1).map((part, at) => pieces[at].endsWith("«") ? part : look(part));
      let next = 0;
      return table[key].replace(/\{(\d*)\}/g, (_, number) => parts[number ? Number(number) - 1 : next++] ?? "");
    }
    return text;
  }

  return text => {
    const core = squeeze(text);
    if (!/\p{L}{2}/u.test(core)) return text;
    let result = known.get(core);
    if (result === undefined) {
      if (known.size > 5000) known.clear();
      known.set(core, result = look(core));
    }
    if (result === core) return text;
    return text.match(/^\s*/)![0] + result + (result && text.match(/\s*$/)![0]);
  };
}

let say = (text: string) => text;
/** For windows of the system, which are not part of the page. */
export const spoken = (text: string) => say(text);

/** Source code, logs and whatever the user wrote. */
const verbatim = ".cm-editor, pre, code, textarea, script, style, [translate=no]";
const attributes = ["title", "aria-label", "placeholder", "alt", "label"];
const roots = new Map<Node, MutationObserver>();
const german = new WeakMap<Node, { original: string; shown: string }>();
const germanAttributes = new WeakMap<Element, Map<string, { original: string; shown: string }>>();
let on = false;

/** An option without a value of its own is worth its text. */
const isValue = (element: Element) => element.localName === "option" && !element.hasAttribute("value");

function text(node: Text) {
  const parent = node.parentElement;
  if (!parent || parent.closest(verbatim) || isValue(parent)) return;
  const before = german.get(node);
  const original = before && before.shown === node.data ? before.original : node.data;
  const shown = on ? say(original) : original;
  german.set(node, { original, shown });
  if (shown !== node.data) node.data = shown;
}

function attribute(element: Element, name: string) {
  const value = element.getAttribute(name);
  if (value === null || element.closest(verbatim)) return;
  let all = germanAttributes.get(element);
  if (!all) germanAttributes.set(element, all = new Map());
  const before = all.get(name);
  const original = before && before.shown === value ? before.original : value;
  const shown = on ? say(original) : original;
  all.set(name, { original, shown });
  if (shown !== value) element.setAttribute(name, shown);
}

function tree(node: Node) {
  if (node.nodeType === 3) return text(node as Text);
  if (node.nodeType !== 1) return;
  const element = node as Element;
  if (element.matches(verbatim)) return;
  for (const name of attributes) attribute(element, name);
  node.childNodes.forEach(tree);
}

/** Translates everything below this node from now on, also in a second window. */
export function watch(root: Node): () => void {
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === "characterData") text(change.target as Text);
      else if (change.type === "attributes") attribute(change.target as Element, change.attributeName!);
      else change.addedNodes.forEach(tree);
    }
  });
  roots.set(root, observer);
  if (on) begin(root, observer);
  return () => {
    observer.disconnect();
    roots.delete(root);
  };
}

function begin(root: Node, observer: MutationObserver) {
  tree(root);
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributeFilter: attributes });
}

/** Turns the translation on or off, also while OpenMCI runs. */
export async function showEnglish(english: boolean) {
  if (english === on) return;
  if (english) say = translator({ ...frame, ...(await import("./english")).pages });
  else say = text => text;
  on = english;
  for (const [root, observer] of roots) {
    observer.disconnect();
    if (on) begin(root, observer);
    else tree(root);
  }
}
