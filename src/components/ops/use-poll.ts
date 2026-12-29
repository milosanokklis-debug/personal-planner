"use client";

import * as React from "react";

const MAX_BACKOFF_MS = 5 * 60_000;

/**
 * Calls `poll` every `ms` while the tab is visible (resource budget: D1 Free counts every row the hub reads, and a
 * forgotten tab otherwise lists every hub job 8,640 times a day). No call while hidden; one as soon as the tab shows
 * again. `poll` returns false on a failed or 503 answer: the wait then doubles, up to 5 minutes, until a success.
 * `ms` null: no calls.
 */
export function useVisiblePoll(poll: () => Promise<boolean>, ms: number | null) {
  const latest = React.useRef(poll);
  React.useEffect(() => {
    latest.current = poll;
  });
  React.useEffect(() => {
    if (ms === null) return;
    let alive = true;
    let busy = false;
    let wait = ms;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => (document.hidden ? schedule() : void run()), wait);
    };
    const run = async () => {
      if (busy) return;
      busy = true;
      clearTimeout(timer);
      const ok = await latest.current().catch(() => false);
      busy = false;
      if (!alive) return;
      wait = ok ? ms : Math.min(wait * 2, MAX_BACKOFF_MS);
      schedule();
    };
    const onVisibility = () => {
      if (!document.hidden) void run();
    };
    document.addEventListener("visibilitychange", onVisibility);
    schedule();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ms]);
}

/** Re-reads one field of a planner /api/ops route on an interval (the page state changes without a reload). */
export function usePoll<T>(path: string, field: string, initial: T, ms = 30_000) {
  const [data, setData] = React.useState<T>(initial);
  const [down, setDown] = React.useState(false);
  const reload = React.useCallback(async () => {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) {
        setDown(true);
        return false;
      }
      setData(((await res.json()) as Record<string, T>)[field]);
      setDown(false);
      return true;
    } catch {
      setDown(true);
      return false;
    }
  }, [path, field]);
  useVisiblePoll(reload, ms);
  return { data, down, reload };
}
