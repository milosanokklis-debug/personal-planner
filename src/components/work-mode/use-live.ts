"use client";

import * as React from "react";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { getJson } from "./bits";
import { failure, onNetwork, useReadNow } from "./use-kanban";

/** A planner route's data, read on open, when the network comes back and every `every(data)` ms while the tab shows. A failed read keeps the last data. */
export function useLive<T>(url: string, initial: T | null, every: (data: T | null) => number) {
  const [data, setData] = React.useState(initial);
  const [failed, setFailed] = React.useState("");
  const online = React.useSyncExternalStore(onNetwork, () => navigator.onLine, () => true);
  const reload = React.useCallback(async () => {
    const r = await getJson<T>(url);
    setFailed(r.ok ? "" : r.code === "old_hub" ? "The hub needs an update before this works." : failure(r));
    if (r.ok) setData(r.value);
    return r.ok;
  }, [url]);
  useVisiblePoll(reload, every(data));
  useReadNow(reload);
  return { data, online, /** Why the data is old or missing, or "". */ stale: online ? failed : "You are offline.", reload };
}
