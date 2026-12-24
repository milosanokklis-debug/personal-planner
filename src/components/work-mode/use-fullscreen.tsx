"use client";

import * as React from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { WmButton } from "./controls";

/**
 * Fullscreen for an embedded console or chat panel. The same <section> gets `className` (fixed, viewport-sized), so
 * nothing remounts: state, draft, focus and scroll stay. Render `placeholder` just before the section (it holds the
 * panel's height in the page) and `toggle` in its header. Esc collapses; the page does not scroll while open.
 */
export function useFullscreen(name: string, base: string, height: string) {
  const [fs, setFs] = React.useState(false);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const first = React.useRef(true);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    toggleRef.current?.focus();
  }, [fs]);

  React.useEffect(() => {
    if (!fs) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setFs(false);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // An ancestor still holding a transform animation (the dashboard's enter) becomes the containing block of a fixed child.
    const frozen: [HTMLElement, string][] = [];
    for (let el = toggleRef.current?.parentElement; el; el = el.parentElement) {
      if (getComputedStyle(el).animationName !== "none") {
        frozen.push([el, el.style.animationName]);
        el.style.setProperty("animation-name", "none");
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      for (const [el, name] of frozen) el.style.setProperty("animation-name", name);
    };
  }, [fs]);

  return {
    fs,
    className: fs
      ? `${base} fixed inset-0 z-50 h-dvh w-screen max-w-none! rounded-none border-0 [&>*]:px-[max(1rem,calc((100%-960px)/2))]! [&_[role=log]_*]:text-base [&_textarea]:text-base pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]`
      : `${base} ${height}`,
    placeholder: fs ? <div aria-hidden className={height} /> : null,
    toggle: (
      <WmButton ref={toggleRef} onClick={() => setFs((v) => !v)} aria-pressed={fs} aria-label={`${fs ? "Collapse" : "Expand"} ${name} ${fs ? "to the small panel" : "to fullscreen"}`}>
        {fs ? <Minimize2 aria-hidden className="size-3" /> : <Maximize2 aria-hidden className="size-3" />} {fs ? "Collapse" : "Expand"}
      </WmButton>
    ),
  };
}
