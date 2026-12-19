"use client";

import * as React from "react";
import type { PcAgent } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { H1, LABEL, MONO } from "./bits";
import { TimerAgentSection } from "./timer-agent-section";

const REFRESH_MS = 60_000;

/** The PC timer agents by device; refreshed every 60 s while the tab is visible. */
export function TimerAgentsPane({ initial }: { initial: PcAgent[] }) {
  const [rows, setRows] = React.useState(initial);
  useVisiblePoll(async () => {
    const res = await fetch("/api/ops/timer-agents", { cache: "no-store" });
    if (!res.ok) return false;
    setRows(((await res.json()) as { agents: PcAgent[] }).agents);
    return true;
  }, REFRESH_MS);
  const devices = new Map<string, PcAgent[]>();
  for (const r of rows) (devices.get(r.device_id) ?? devices.set(r.device_id, []).get(r.device_id)!).push(r);
  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-6">
      <h1 className={H1}>Timer agents</h1>
      <p className={`${LABEL} mt-1`}>When each agent on your PC runs, what it watches, and what it knows. A change reaches the PC within a minute.</p>
      {rows.length === 0 ? <p className="mt-4 text-[13px] text-wm-subtle">No PC has reported its timer agents yet. Run ops-pc setup on the PC.</p> : null}
      {[...devices].map(([id, list]) => (
        <section key={id} aria-labelledby={`dev-${id}`} className="mt-6 grid gap-3">
          <h2 id={`dev-${id}`} translate="no" className={`text-[13px] font-medium text-wm-muted ${MONO}`}>{list[0].device_name}</h2>
          {list.map((r) => <TimerAgentSection key={r.agent} device={r.device_id} agent={r.agent} row={r} />)}
        </section>
      ))}
    </div>
  );
}
