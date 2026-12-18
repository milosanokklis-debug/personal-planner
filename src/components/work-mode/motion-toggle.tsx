"use client";

import * as React from "react";
import { WavesHorizontal } from "lucide-react";

/** Work Mode's animation switch: localStorage["wm-motion"], else the OS reduced-motion setting. */
export type WmMotion = "on" | "off";

const KEY = "wm-motion";
const EVENT = "wm-motion";
const REDUCE = "(prefers-reduced-motion: reduce)";

const reduceQuery = () => (typeof window.matchMedia === "function" ? window.matchMedia(REDUCE) : null);

// Blocked storage (Safari with cookies blocked, a sandboxed frame, a full quota) throws; the choice then lasts for this page.
let unsaved: WmMotion | null = null;

function readStored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function getSnapshot(): WmMotion {
  const stored = unsaved ?? readStored();
  if (stored === "on" || stored === "off") return stored;
  return reduceQuery()?.matches ? "off" : "on";
}

function subscribe(onChange: () => void) {
  const mq = reduceQuery();
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  mq?.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
    mq?.removeEventListener("change", onChange);
  };
}

/** "off" on the server and during hydration, so nothing flashes; the stored or OS setting right after. */
export function useWmMotion(): WmMotion {
  return React.useSyncExternalStore(subscribe, getSnapshot, () => "off");
}

/** Panel entry: true only when the pane mounts with motion on (never on the hydration render). */
export function useEnter(): boolean {
  const motion = useWmMotion();
  const [enter] = React.useState(motion === "on");
  return enter;
}

/** The entry class for a pane's top-level panel, and its stagger index (0 to 5). */
export const enterCls = (enter: boolean) => (enter ? "wm-enter" : "");
export const stagger = (i: number) => ({ "--wm-i": i }) as React.CSSProperties;

function setMotion(v: WmMotion) {
  try {
    localStorage.setItem(KEY, v);
    unsaved = null;
  } catch {
    unsaved = v;
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The rail's Motion item: a switch that turns every Work Mode animation on or off. */
export function MotionToggle({ className }: { className: string }) {
  const motion = useWmMotion();
  return (
    // raw: a rail item (role=switch), styled with the rail's links by .wm-rail-item
    <button type="button" role="switch" aria-checked={motion === "on"} onClick={() => setMotion(motion === "on" ? "off" : "on")} className={className}>
      <WavesHorizontal aria-hidden className="size-3" strokeWidth={1.75} />
      <span>Motion</span>
    </button>
  );
}

/** Carries the motion setting for content outside WorkShell (the loading skeleton). */
export function MotionScope({ className, children }: { className: string; children: React.ReactNode }) {
  return <div data-wm-motion={useWmMotion()} className={className}>{children}</div>;
}
