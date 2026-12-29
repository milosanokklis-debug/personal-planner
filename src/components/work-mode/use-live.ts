"use client";

import * as React from "react";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { getJson } from "./bits";
import { failure, onNetwork, useReadNow } from "./use-kanban";

/** For data that grows: where the next read goes, and how its answer joins what is there. */
type Growing<T> = { url: (d: T) => string; join: (d: T, next: T) => T };

/**
 * A planner route's data, read on open, when the network comes back and every `every(data, failed)` ms while the tab shows (null:
 * not again). A failed read keeps the last data. `growing` must stay the same object.
 */
export function useLive<T>(url: string, initial: T | null, every: (data: T | null, failed: boolean) => number | null, growing?: Growing<T>) {
  const [data, setData] = React.useState(initial);
  const latest = React.useRef(data);
  const [failed, setFailed] = React.useState("");
  const [oldHub, setOldHub] = React.useState(false);
  const online = React.useSyncExternalStore(onNetwork, () => navigator.onLine, () => true);
  const change = React.useCallback((to: (d: T | null) => T) => {
    latest.current = to(latest.current);
    setData(latest.current);
  }, []);
  const reload = React.useCallback(async () => {
    const r = await getJson<T>(growing && latest.current ? growing.url(latest.current) : url);
    const old = !r.ok && r.code === "old_hub";
    if (r.ok || old) setOldHub(old); // a hub that is down is not a newer one
    setFailed(r.ok ? "" : old ? "The hub needs an update before this works." : failure(r));
    if (r.ok) change((d) => (growing && d ? growing.join(d, r.value) : r.value));
    return r.ok;
  }, [url, growing, change]);
  useVisiblePoll(reload, every(data, failed !== ""));
  useReadNow(reload);
  return { data, online, /** Why the data is old or missing, or "". */ stale: online ? failed : "You are offline.", oldHub, reload, change };
}
