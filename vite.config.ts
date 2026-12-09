// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vite";

// Editor and React in their own files, so the app code stays small and each part is cached separately.
export default defineConfig({
  // Rust builds and the toolchain change thousands of files; watching them crashes the dev server (EBUSY).
  server: { watch: { ignored: ["**/src-tauri/**", "**/.toolchain/**", "**/graphify-out/**"] } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules[\\/](@codemirror|codemirror|crelt|style-mod|w3c-keyname)[\\/]/.test(id)) return "editor";
          if (/node_modules[\\/]@lezer[\\/]/.test(id)) return "parser";
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
        },
      },
    },
  },
});
