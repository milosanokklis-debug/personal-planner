"use client";

import * as React from "react";
import { useVisiblePoll } from "@/components/ops/use-poll";
import type { KitUpdate } from "@/lib/ops/kit-updates-shape";
import type { Lane } from "@/lib/ops/lane";
import { When } from "./display";

// Budget: one call on mount, then every 5 min while the tab is visible; the route caches the hub reads for 60 s.
const POLL_MS = 300_000;
const MAX_LINES = 3;

/** null: the call failed; the poll tries again (with backoff). */
async function fetchUpdates(lane: Lane): Promise<KitUpdate[] | null> {
  const res = await fetch(`/api/ops/kit-updates?lane=${lane}`);
  return res.ok ? ((await res.json()) as { updates: KitUpdate[] }).updates : null;
}

/** When each device of the lane last ran a kit update, in the user's zone; red with the failing line on a failure. */
export function KitUpdated({ lane, className = "" }: { lane: Lane; className?: string }) {
  const [list, setList] = React.useState<KitUpdate[]>([]);
  React.useEffect(() => {
    let live = true;
    fetchUpdates(lane)
      .then((u) => live && u && setList(u))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lane]);
  useVisiblePoll(async () => {
    const u = await fetchUpdates(lane);
    if (u) setList(u);
    return u !== null;
  }, POLL_MS);
  if (!list.length) return null;
  const one = list.length === 1;
  return (
    <ul aria-label="Last kit update" className={`font-wm-mono text-xs leading-4 text-wm-muted ${className}`}>
      {list.slice(0, MAX_LINES).map((u) => (
        <li key={u.device}>
          <span title={u.failure ?? undefined} className={u.failure ? "text-wm-red" : undefined}>
            {one ? "Updated" : u.device} <When at={u.at} named />
          </span>
          {u.failure ? <span className="sr-only">Last update failed: {u.failure}</span> : null}
        </li>
      ))}
      {list.length > MAX_LINES ? <li>+{list.length - MAX_LINES}</li> : null}
    </ul>
  );
}
