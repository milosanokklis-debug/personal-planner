"use client";

import * as React from "react";

import type { CalItem } from "@/components/calendar/layout";
import { failure, JSON_HEADERS } from "@/components/calendar/api-failure";
import type { TimeRange } from "@/components/calendar/edit-time";

/** A time change, optionally with a new title. */
export type BlockEdit = TimeRange & { title?: string };
type Patch = BlockEdit & { locked: true };
type State = { base: CalItem[]; patches: Map<string, Patch>; gone: Set<string> };

/**
 * Optimistic edits for planner blocks: patches and deletes show at once, revert on failure,
 * and are dropped when the server sends fresh items (after router.refresh).
 */
export function useBlockEdits(items: CalItem[], refresh?: () => void) {
  const [state, setState] = React.useState<State>({ base: items, patches: new Map(), gone: new Set() });
  const [error, setError] = React.useState<string | null>(null);
  // Latest ranges, readable synchronously so quick repeated key presses build on each other.
  const live = React.useRef(new Map<string, BlockEdit>());
  // Per-block save counter: a failed save only reverts when no newer save has started.
  const seq = React.useRef(new Map<string, number>());
  // Saves run one at a time per block, and a revert goes back to the last range the server accepted.
  const chain = React.useRef(new Map<string, Promise<void>>());
  const accepted = React.useRef(new Map<string, BlockEdit>());

  let cur = state;
  if (state.base !== items) {
    cur = { base: items, patches: new Map(), gone: new Set() };
    setState(cur);
  }
  React.useEffect(() => {
    live.current = new Map();
    accepted.current = new Map();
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

  const save = React.useCallback(
    async (item: CalItem, next: BlockEdit) => {
      if (next.start === item.start && next.end === item.end && (next.title ?? item.title) === item.title) return;
      const all = { ...accepted.current.get(item.id), ...live.current.get(item.id), ...next };
      live.current.set(item.id, all);
      const mine = (seq.current.get(item.id) ?? 0) + 1;
      seq.current.set(item.id, mine);
      setError(null);
      setState((s) => ({ ...s, patches: new Map(s.patches).set(item.id, { ...s.patches.get(item.id), ...next, locked: true }) }));
      const revert = (msg: string) => {
        if (seq.current.get(item.id) !== mine) return;
        const prev = accepted.current.get(item.id);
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
      const run = async () => {
        try {
          const res = await fetch(`/api/planner/sessions/${encodeURIComponent(item.id)}`, {
            method: "PATCH",
            headers: JSON_HEADERS,
            body: JSON.stringify(next),
          });
          if (res.ok) {
            accepted.current.set(item.id, { ...accepted.current.get(item.id), ...next });
            refresh?.();
          } else revert(await failure(res, "Could not save this block."));
        } catch {
          revert("Could not save this block.");
        }
      };
      const queued = (chain.current.get(item.id) ?? Promise.resolve()).then(run);
      chain.current.set(item.id, queued);
      await queued;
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

  return { items: merged, error, clearError: () => setError(null), save, remove, create, setError };
}
