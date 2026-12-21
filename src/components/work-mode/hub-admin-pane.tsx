"use client";

import * as React from "react";
import type { AdminHealth, AdminUsage, AuditorsResponse, DeviceUsage, FindingsResponse, SweepReport } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { Columns } from "./columns";
import { DASH_H1 } from "./dash";
import { AuditorsPanel, FindingsList, SweepHistory } from "./hub-admin-auditors";
import { AgentsPanel, CostPanel, HealthPanel, PcPanel, getValue, type Got } from "./hub-admin-panels";
import { D1Reads } from "./usage-panels";

/** Resource budget: /admin/health is cached 60 s on the server, so one visible tab costs at most 1,440 hub reads a day. */
const HEALTH_POLL_MS = 60_000;

type Audit = { auditors: Got<AuditorsResponse>; findings: Got<FindingsResponse>; sweeps: Got<{ sweeps: SweepReport[] }> };

/**
 * The Hub lane's admin dashboard: Agents and Cost on the left, PC, Health and D1 reads on the right, health refreshed every
 * minute; with `audit`, the Auditors panel full width below, then the findings and the sweep history.
 */
export function HubAdminPane({ health: initialHealth, usage, windows, now: initialNow, audit }: {
  health: Got<AdminHealth>; usage: Got<AdminUsage>; windows: Got<DeviceUsage[]>; now: number; audit?: Audit;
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
  const names = Object.fromEntries(("value" in health && health.value?.devices.map((d) => [d.id, d.name])) || []);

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
          right={[<PcPanel key="pc" health={health} windows={windows} now={now} className="order-3" />, <HealthPanel key="health" health={health} now={now} className="order-4" />,
            <D1Reads key="d1" d1={"value" in usage ? usage.value?.d1 : undefined} className="order-4" />]}
          after={audit && (
            <div className="order-5 grid min-w-0 gap-3 @4xl:grid-cols-12 @4xl:items-start">
              <AuditorsPanel initial={audit.auditors} className="@4xl:col-span-12" />
              <FindingsList initial={audit.findings} className="@4xl:col-span-7" />
              <SweepHistory initial={audit.sweeps} names={names} now={now} className="@4xl:col-span-5" />
            </div>
          )}
        />
      </div>
    </div>
  );
}
