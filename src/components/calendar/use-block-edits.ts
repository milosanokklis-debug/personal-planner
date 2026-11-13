"use client";

import * as React from "react";

import type { CalItem } from "@/components/calendar/layout";
import type { TimeRange } from "@/components/calendar/edit-time";

type Patch = TimeRange & { locked: true };
type State = { base: CalItem[]; patches: Map<string, Patch>; gone: Set<string> };

const JSON_HEADERS = { "Content-Type": "application/json" };
const REASONS: Record<string, string> = {
  "past-times": "That time has already passed.",
  "invalid-times": "Those times are not valid.",
  "not-deletable": "This block cannot be deleted.",
  "not-found": "That block no longer exists.",
};

async function failure(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => ({}));
  return REASONS[data?.error as string] ?? fallback;
}

/**
 * Optimistic edits for planner blocks: patches and deletes show at once, revert on failure,
 * and are dropped when the server sends fresh items (after router.refresh).
 */
export function useBlockEdits(items: CalItem[], refresh?: () => void) {
  const [state, setState] = React.useState<State>({ base: items, patches: new Map(), gone: new Set() });
  const [error, setError] = React.useState<string | null>(null);
  // Latest ranges, readable synchronously so quick repeated key presses build on each other.
  const live = React.useRef(new Map<string, TimeRange>());

  let cur = state;
  if (state.base !== items) {
    cur = { base: items, patches: new Map(), gone: new Set() };
    setState(cur);
  }
  React.useEffect(() => {
    live.current = new Map();
  }, [items]);

  const merged = React.useMemo(
    () =>
      cur.base.flatMap((i) => {
        if (cur.gone.has(i.id)) return [];
        const p = cur.patches.get(i.id);
        return [p ? { ...i, ...p } : i];
      }),
    [cur],
  );

  const rangeOf = React.useCallback((item: CalItem): TimeRange => live.current.get(item.id) ?? { start: item.start, end: item.end }, []);

  const save = React.useCallback(
    async (item: CalItem, next: TimeRange) => {
      const prev = live.current.get(item.id);
      if (next.start === item.start && next.end === item.end) return;
      live.current.set(item.id, next);
      setError(null);
      setState((s) => ({ ...s, patches: new Map(s.patches).set(item.id, { ...next, locked: true }) }));
      const revert = (msg: string) => {
        if (prev) live.current.set(item.id, prev);
        else live.current.delete(item.id);
        setState((s) => {
          const patches = new Map(s.patches);
          if (prev) patches.set(item.id, { ...prev, locked: true });
          else patches.delete(item.id);
          return { ...s, patches };
        });
        setError(msg);
      };
      try {
        const res = await fetch(`/api/planner/sessions/${encodeURIComponent(item.id)}`, {
          method: "PATCH",
          headers: JSON_HEADERS,
          body: JSON.stringify(next),
        });
        if (res.ok) refresh?.();
        else revert(await failure(res, "Could not move this block."));
      } catch {
        revert("Could not move this block.");
      }
    },
    [refresh],
  );

  const remove = React.useCallback(
    async (item: CalItem) => {
      setError(null);
      setState((s) => ({ ...s, gone: new Set(s.gone).add(item.id) }));
      const revert = (msg: string) => {
        setState((s) => {
          const gone = new Set(s.gone);
          gone.delete(item.id);
          return { ...s, gone };
        });
        setError(msg);
      };
      try {
        const res = await fetch(`/api/planner/sessions/${encodeURIComponent(item.id)}`, { method: "DELETE" });
        if (res.ok) refresh?.();
        else revert(await failure(res, "Could not delete this block."));
      } catch {
        revert("Could not delete this block.");
      }
    },
    [refresh],
  );

  /** Resolves to an error message, or null on success. */
  const create = React.useCallback(
    async (title: string, r: TimeRange): Promise<string | null> => {
      try {
        const res = await fetch("/api/planner/sessions", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ title, start: r.start, end: r.end }),
        });
        if (!res.ok) return failure(res, "Could not create this block.");
        refresh?.();
        return null;
      } catch {
        return "Could not create this block.";
      }
    },
    [refresh],
  );

  return { items: merged, error, clearError: () => setError(null), rangeOf, save, remove, create, setError };
}
