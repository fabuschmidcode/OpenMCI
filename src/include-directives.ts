// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { cppLanguage } from "@codemirror/lang-cpp";

export function includedHeaders(source: string) {
  const result = new Set<string>();
  cppLanguage.parser.parse(source).iterate({
    enter({ node, name }) {
      if (name !== "PreprocDirective" || !node.getChild("#include")) return;
      const literal = node.getChild("SystemLibString") ?? node.getChild("String");
      if (!literal) return;
      const value = source.slice(literal.from, literal.to);
      const match = /^(?:<([A-Za-z0-9_.-]+\.h)>|"([A-Za-z0-9_.-]+\.h)")$/.exec(value);
      if (match) result.add(match[1] ?? match[2]);
    },
  });
  return [...result];
}
