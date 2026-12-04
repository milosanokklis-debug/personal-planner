"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { H2 } from "./bits";

type PanelState = "open" | "closed";

const EVENT = "wm-panel";
// Blocked storage (Safari with cookies blocked, a sandboxed frame, a full quota) throws; the choice then lasts for this page.
const unsaved = new Map<string, PanelState>();

function read(key: string): PanelState {
  const kept = unsaved.get(key);
  if (kept) return kept;
  try {
    return localStorage.getItem(key) === "closed" ? "closed" : "open";
  } catch {
    return "open";
  }
}

function write(key: string, v: PanelState) {
  try {
    localStorage.setItem(key, v);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, v);
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/** A project page panel the owner folds; its state is localStorage["wm-panel:<projectId>:<id>"] ("open"/"closed"). */
export function CollapsiblePanel({ projectId, id, title, children, className = "", style }: {
  projectId: string; id: string; title: string; children: React.ReactNode; className?: string; style?: React.CSSProperties;
}) {
  const key = `wm-panel:${projectId}:${id}`;
  const open = React.useSyncExternalStore(subscribe, () => read(key), () => "open") === "open";
  const uid = React.useId();
  return (
    <section aria-labelledby={`${uid}-h`} className={`grid min-w-0 gap-2 ${className}`} style={style}>
      <h2 id={`${uid}-h`} className={`text-wm-text ${H2}`}>
        <button type="button" aria-expanded={open} aria-controls={`${uid}-b`} onClick={() => write(key, open ? "closed" : "open")}
          className="wm-hover -mx-1 inline-flex min-h-8 items-center gap-1.5 rounded-tile px-1 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
          <ChevronDown aria-hidden strokeWidth={1.75} className={`size-4 text-wm-muted transition-transform ${open ? "" : "-rotate-90"}`} />
          {title}
        </button>
      </h2>
      <div id={`${uid}-b`} hidden={!open} className="grid min-w-0 gap-2">{children}</div>
    </section>
  );
}
