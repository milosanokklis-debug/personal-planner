import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { ConsolePane } from "@/components/work-mode/console-pane";
import { DashboardPane } from "@/components/work-mode/dashboard-pane";
import { WorkShell } from "@/components/work-mode/shell";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import { withHub } from "@/lib/ops/hub";
import { buildBoard } from "@/lib/ops/work-mode-board";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";
import { FAILURE_TEXT, pageLane, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The request time, read once per server render (the last-7-days totals bucket days from it). */
const requestTime = () => Date.now();

/** The lane dashboard: statistics, the jobs that need the owner, active repos and a small console window. */
export default async function WorkModeHome({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  // Old "Ask the console" links: the full console has its own route now.
  const about = (await searchParams).about;
  if (typeof about === "string" && about) redirect(`/ops/work-mode/console?lane=${lane}&about=${encodeURIComponent(about)}`);
  // One job list feeds both the sidebar and the dashboard.
  const [views, snap] = await Promise.all([
    withHub(async (c) => {
      const jobs = await c.listJobs();
      return { board: buildBoard(jobs, lane), dash: buildDashboard(jobs, lane, requestTime()) };
    }),
    withHub(async (c): Promise<ConsoleSnapshot> => {
      const [console, messages] = await Promise.all([c.getConsole(lane), c.consoleMessages(lane)]);
      return { console, messages };
    }),
  ]);
  const error = views.ok ? undefined : FAILURE_TEXT[views.reason];
  return (
    <WorkShell lane={lane} board={views.ok ? views.value.board : null} boardError={error} activeView="dashboard">
      <DashboardPane key={lane} lane={lane} initial={views.ok ? views.value.dash : null} error={error}>
        <ConsolePane key={lane} lane={lane} initial={snap.ok ? snap.value : null} embedded />
      </DashboardPane>
    </WorkShell>
  );
}
