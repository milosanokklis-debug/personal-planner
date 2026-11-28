"use client";

import * as React from "react";
import { Search } from "lucide-react";

/** Client-side filter text shared by the header search box and the project/task lists. */
const Ctx = React.createContext<{ q: string; setQ: (q: string) => void }>({ q: "", setQ: () => {} });

export function SearchProvider({ children }: { children: React.ReactNode }) {
  const [q, setQ] = React.useState("");
  const value = React.useMemo(() => ({ q, setQ }), [q]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useWorkSearch = () => React.useContext(Ctx).q;

/** True when every word of the query is in one of the fields (case-insensitive). */
export function matches(q: string, ...fields: (string | null | undefined)[]): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** ⌘K / Ctrl+K or "/" (outside a text field) focuses the box; Esc clears it. */
export function SearchBox() {
  const { q, setQ } = React.useContext(Ctx);
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <label className="flex h-9 w-full max-w-72 items-center gap-2 rounded-tile border border-wm-border bg-wm-card px-3 text-wm-muted focus-within:border-wm-blue">
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        aria-label="Search projects and tasks"
        aria-keyshortcuts="Meta+K Control+K /"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setQ("");
        }}
        placeholder="Search…"
        className="min-w-0 flex-1 bg-transparent text-sm text-wm-text outline-none placeholder:text-wm-subtle"
      />
      <kbd aria-hidden="true" className="rounded-tile border border-wm-border bg-wm-card-2 px-1.5 font-mono text-2xs text-wm-muted">⌘K</kbd>
    </label>
  );
}
