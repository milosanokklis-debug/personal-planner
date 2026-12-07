"use client";

import * as React from "react";
import { useStored } from "./collapsible-panel";

const MIN_W = 240;
const MAX_W = 560;
const DEFAULT_W = 320;
const STEP = 16;
const clamp = (w: number) => Math.min(MAX_W, Math.max(MIN_W, Math.round(w)));

/** The desktop sidebar's width (localStorage["wm-sidebar-w"]) and fold (localStorage["wm-sidebar-collapsed"]). */
export function useSidebarLayout() {
  const [w, setW] = useStored("wm-sidebar-w", String(DEFAULT_W));
  const [folded, setFolded] = useStored("wm-sidebar-collapsed", "false");
  const stored = Number(w);
  const width = stored > 0 ? clamp(stored) : DEFAULT_W;
  return {
    width,
    setWidth: (next: number) => setW(String(clamp(next))),
    collapsed: folded === "true",
    toggleCollapsed: () => setFolded(folded === "true" ? "false" : "true"),
  };
}

const KEYS: Record<string, (w: number) => number> = {
  ArrowLeft: (w) => w - STEP,
  ArrowRight: (w) => w + STEP,
  Home: () => MIN_W,
  End: () => MAX_W,
};

/** The drag handle on the sidebar's right edge: pointer drag, arrow keys (16px), Home/End, double click for 320px. */
export function ResizeHandle({ width, onResize, onLive }: { width: number; onResize: (w: number) => void; onLive: (w: number | null) => void }) {
  const drag = React.useRef<{ x: number; w: number; now: number } | null>(null);
  return (
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize sidebar"
      aria-valuenow={width} aria-valuemin={MIN_W} aria-valuemax={MAX_W}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: width, now: width };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        drag.current.now = clamp(drag.current.w + e.clientX - drag.current.x);
        onLive(drag.current.now);
      }}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        onResize(drag.current.now);
        drag.current = null;
        onLive(null);
      }}
      onDoubleClick={() => onResize(DEFAULT_W)}
      onKeyDown={(e) => {
        const next = KEYS[e.key];
        if (!next) return;
        e.preventDefault();
        onResize(next(width));
      }}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors after:duration-(--wm-dur-hover) hover:after:bg-wm-border-strong focus-visible:after:bg-wm-blue active:after:bg-wm-blue" />
  );
}
