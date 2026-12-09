// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { watch } from "../translate";

const placeKey = "core-studio.panel-window.v1";

/** Where the window was last; it never opens on a screen that is gone, the system moves it back. */
function lastPlace(): string {
  try {
    const { x, y, width, height } = JSON.parse(localStorage.getItem(placeKey) ?? "");
    if ([x, y, width, height].every(Number.isFinite)) return `left=${x},top=${y},width=${Math.max(400, width)},height=${Math.max(250, height)}`;
  } catch { /* the first time */ }
  return "width=900,height=520";
}

/** Shows its content in a window of its own, for example on a second screen. Everything still runs in the main window. */
export function PopOut({ title, close, children }: { title: string; close(): void; children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement>();
  const closed = useRef(close);
  closed.current = close;

  useEffect(() => {
    const popup = window.open("about:blank", "core-studio-panel", `popup,${lastPlace()}`);
    if (!popup) return closed.current();
    const page = popup.document;
    page.title = title;
    page.body.className = "pop-out";
    const style = () => {
      page.head.querySelectorAll("style, link").forEach(node => node.remove());
      document.querySelectorAll("style, link[rel=stylesheet]").forEach(node => {
        const copy = page.importNode(node, true);
        if (node instanceof HTMLLinkElement) copy.setAttribute("href", node.href);
        page.head.append(copy);
      });
    };
    const look = () => {
      page.documentElement.lang = document.documentElement.lang;
      page.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "";
    };
    style();
    look();
    const styles = new MutationObserver(style), looks = new MutationObserver(look);
    styles.observe(document.head, { childList: true });
    looks.observe(document.documentElement, { attributes: true });
    setHost(page.body);
    const unwatch = watch(page.body);

    const remember = () => localStorage.setItem(placeKey, JSON.stringify({ x: popup.screenX, y: popup.screenY, width: popup.innerWidth, height: popup.innerHeight }));
    const watching = setInterval(() => { if (popup.closed) closed.current(); else remember(); }, 1000);
    const gone = () => closed.current();
    popup.addEventListener("pagehide", gone);
    const listening = listen("panel-window-closed", gone);
    const end = () => {
      popup.close();
      void invoke("close_panel_window").catch(() => undefined);
    };
    window.addEventListener("pagehide", end);
    return () => {
      clearInterval(watching);
      unwatch();
      styles.disconnect();
      looks.disconnect();
      popup.removeEventListener("pagehide", gone);
      window.removeEventListener("pagehide", end);
      void listening.then(stop => stop(), () => undefined);
      end();
    };
  }, []);
  return host ? createPortal(children, host) : null;
}
