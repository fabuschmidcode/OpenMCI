// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Overview of the global and static variables a sketch declares by hand.
import { cppLanguage } from "@codemirror/lang-cpp";

export type Variable = { name: string; type: string; value: string; path: string; line: number; constant: boolean };

const declarators = new Set(["Identifier", "InitDeclarator", "ArrayDeclarator", "PointerDeclarator", "ReferenceDeclarator"]);

export function findVariables(path: string, text: string): Variable[] {
  const found: Variable[] = [];
  const tree = cppLanguage.parser.parse(text);
  const lineOf = (position: number) => text.slice(0, position).split("\n").length;
  tree.iterate({
    enter(node) {
      // Only what lives as long as the program: function bodies and classes have their own variables.
      if (["FunctionDefinition", "ClassSpecifier", "StructSpecifier", "TemplateDeclaration", "UnionSpecifier"].includes(node.name)) return false;
      if (node.name !== "Declaration") return true;
      const declaration = node.node;
      let type: string | undefined;
      for (let child = declaration.firstChild; child; child = child.nextSibling) {
        if (!declarators.has(child.name)) continue;
        // The name itself, not one inside the initial value.
        let inner = child;
        while (inner.name !== "Identifier") {
          const next = inner.getChild("Identifier") ?? inner.getChild("ArrayDeclarator") ?? inner.getChild("PointerDeclarator") ?? inner.getChild("ReferenceDeclarator");
          if (!next) break;
          inner = next;
        }
        if (inner.name !== "Identifier") continue;
        type ??= text.slice(declaration.from, child.from).replace(/\s+/g, " ").trim();
        const whole = text.slice(child.from, child.to);
        const nameEnd = text.slice(inner.to, child.to);
        const equals = nameEnd.indexOf("=");
        found.push({
          name: whole.slice(0, whole.length - nameEnd.length).trim() + nameEnd.slice(0, equals < 0 ? nameEnd.length : equals).trim(),
          type, value: equals < 0 ? "" : nameEnd.slice(equals + 1).replace(/\s+/g, " ").trim().slice(0, 80),
          path, line: lineOf(child.from), constant: /\b(const|constexpr)\b/.test(type),
        });
      }
      return false;
    },
  });
  return found.filter(entry => !/\bextern\b/.test(entry.type));
}
