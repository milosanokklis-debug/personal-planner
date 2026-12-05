"use client";

import * as React from "react";
import type { AdminHealth, AdminUsage, DeviceUsage } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { Columns } from "./columns";
import { DASH_H1 } from "./dash";
import { AgentsPanel, CostPanel, HealthPanel, PcPanel, getValue, type Got } from "./hub-admin-panels";

/** Resource budget: /admin/health is cached 60 s on the server, so one visible tab costs at most 1,440 hub reads a day. */
const HEALTH_POLL_MS = 60_000;

/** The Hub lane's admin dashboard: Agents and Cost on the left, PC and Health on the right; health refreshes every minute. */
export function HubAdminPane({ health: initialHealth, usage, windows, now: initialNow }: {
  health: Got<AdminHealth>; usage: Got<AdminUsage>; windows: Got<DeviceUsage[]>; now: number;
}) {
  const [health, setHealth] = React.useState(initialHealth);
  const [now, setNow] = React.useState(initialNow);

  useVisiblePoll(async () => {
    const got = await getValue<AdminHealth>("/api/ops/hub-admin/health");
    if ("value" in got) {
      setHealth(got);
      setNow(Date.now());
      return true;
    }
    setHealth((prev) => ("value" in prev ? { value: prev.value, error: `${got.error} Showing the last answer.` } : got));
    return false;
  }, HEALTH_POLL_MS);

  return (
    <div className="relative h-full overflow-y-auto bg-wm-dash-ground">
      <header className="flex min-h-12 items-center gap-3 border-b border-wm-dash-line bg-wm-dash-ground px-4 md:min-h-14 md:px-5">
        <h1 className={DASH_H1}>
          <span className="text-wm-lane">hub</span> admin
        </h1>
      </header>
      <div className="@container p-4 md:p-5">
        <Columns
          left={[<AgentsPanel key="agents" initial={usage} className="order-1" />, <CostPanel key="cost" initial={usage} className="order-2" />]}
          right={[<PcPanel key="pc" health={health} windows={windows} now={now} className="order-3" />, <HealthPanel key="health" health={health} now={now} className="order-4" />]}
        />
      </div>
    </div>
  );
}
