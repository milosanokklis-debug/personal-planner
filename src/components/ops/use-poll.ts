"use client";

import * as React from "react";

/**
 * Re-reads one field of a planner /api/ops route on an interval (the page state changes without a reload). Skips the
 * tick while the tab is hidden: a forgotten tab otherwise lists every hub job 8,640 times a day (D1 Free counts rows read).
 */
export function usePoll<T>(path: string, field: string, initial: T, ms = 30_000) {
  const [data, setData] = React.useState<T>(initial);
  const [down, setDown] = React.useState(false);
  const reload = React.useCallback(async () => {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) return setDown(true);
      setData(((await res.json()) as Record<string, T>)[field]);
      setDown(false);
    } catch {
      setDown(true);
    }
  }, [path, field]);
  React.useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) void reload();
    }, ms);
    return () => clearInterval(t);
  }, [reload, ms]);
  return { data, down, reload };
}
