import { requireUser } from "@/lib/auth/session";
import { HubAdminPane } from "@/components/work-mode/hub-admin-pane";
import type { Got } from "@/components/work-mode/hub-admin-panels";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import type { HubResult } from "@/lib/ops/hub";
import { loadAdminHealth, loadAdminUsage, loadAllUsageWindows, loadAuditors, loadFindings, loadSweeps } from "@/lib/ops/hub-admin";
import { opsOwnerId } from "@/lib/ops/owner";
import { FAILURE_TEXT, pageSidebarView, sidebarBoard } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

const requestTime = () => Date.now();
const got = <T,>(r: HubResult<T | null>): Got<T> => (r.ok ? { value: r.value } : { error: FAILURE_TEXT[r.reason] });

export default async function HubAdminPage() {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  const user = await requireUser();
  const [side, sidebarView] = await Promise.all([sidebarBoard("hub"), pageSidebarView()]);
  if (user.id !== opsOwnerId(getDb())) {
    return (
      <WorkShell lane="hub" sidebarView={sidebarView} {...side} activeView="hub-admin">
        <p className="px-4 py-5 text-[13px] text-wm-muted md:px-6">Only the owner sees the admin dashboard.</p>
      </WorkShell>
    );
  }
  const now = requestTime();
  const [health, usage, windows, auditors, findings, sweeps] = await Promise.all([
    loadAdminHealth(now), loadAdminUsage("agent", "7d", now), loadAllUsageWindows(), loadAuditors(now), loadFindings(null, now), loadSweeps(now),
  ]);
  return (
    <WorkShell lane="hub" sidebarView={sidebarView} {...side} activeView="hub-admin">
      <HubAdminPane health={got(health)} usage={got(usage)} windows={got(windows)} now={now}
        audit={{ auditors: got(auditors), findings: got(findings), sweeps: got(sweeps) }} />
    </WorkShell>
  );
}
