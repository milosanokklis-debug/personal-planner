import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { ConsolePane } from "@/components/work-mode/console-pane";
import { DashboardPane } from "@/components/work-mode/dashboard-pane";
import { FeedHealthCard } from "@/components/work-mode/feed-health-card";
import { PhoneDefault } from "@/components/work-mode/phone-default";
import { UsagePanels } from "@/components/work-mode/usage-panels";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import { laneMarks } from "@/lib/ops/checks";
import { loadConsoleSnapshot } from "@/lib/ops/console";
import { readDisplayZone } from "@/lib/ops/display-zone";
import { deriveFeedHealth } from "@/lib/ops/feed-health";
import { loadAdminHealth } from "@/lib/ops/hub-admin";
import { withHub } from "@/lib/ops/hub";
import { loadPersonalTasks } from "@/lib/ops/tasks";
import { buildBoard } from "@/lib/ops/work-mode-board";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";
import { loadLaneUsage } from "@/lib/ops/work-mode-usage";
import { gatedJobs } from "@/lib/ops/jobs-gate";
import { FAILURE_TEXT, pageLabelFilter, pageLane, pageSidebarView, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

async function loadFeedHealth(now: number) {
  const [adminHealth, tasks] = await Promise.all([loadAdminHealth(now), loadPersonalTasks()]);
  return adminHealth.ok && adminHealth.value && tasks.ok ? deriveFeedHealth(adminHealth.value.feeds, tasks.value, now) : null;
}

/** The request time, read once per server render (the last-7-days totals bucket days from it). */
const requestTime = () => Date.now();

/** The lane dashboard: statistics, the jobs that need the owner, active repos, usage panels and a small console window. */
export default async function WorkModeHome({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  const user = await requireUser();
  const lane = await pageLane(searchParams);
  // Old "Ask the console" links: the full console has its own route now.
  const { about, view } = await searchParams;
  if (typeof about === "string" && about) redirect(`/ops/work-mode/console?lane=${lane}&about=${encodeURIComponent(about)}`);
  // One job list feeds both the sidebar and the dashboard.
  const now = requestTime();
  const zone = readDisplayZone(getDb(), user.id);
  const labels = await pageLabelFilter();
  const personal = lane === "personal";
  const [views, snap, usage, health, marks] = await Promise.all([
    withHub(async (c) => {
      const [jobs, projects] = await Promise.all([gatedJobs(c), c.listProjects({ lane })]);
      return { board: buildBoard(jobs, lane, projects, labels), dash: buildDashboard(jobs, lane, now, zone) };
    }),
    withHub((c) => loadConsoleSnapshot(c, lane, user.id)),
    loadLaneUsage(lane, now),
    personal ? loadFeedHealth(now) : null,
    laneMarks(lane),
  ]);
  const error = views.ok ? undefined : FAILURE_TEXT[views.reason];
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} board={views.ok ? views.value.board : null} boardError={error} marks={marks} activeView="dashboard">
      <PhoneDefault lane={lane} skip={view === "dashboard"} />
      <DashboardPane key={lane} lane={lane} initial={views.ok ? views.value.dash : null} error={error}
        health={personal ? <FeedHealthCard health={health} /> : undefined}
        usage={<UsagePanels key={`usage-${lane}`} lane={lane} now={now} initial={usage.ok ? usage.value : null} error={usage.ok ? undefined : FAILURE_TEXT[usage.reason]} />}>
        <ConsolePane key={lane} lane={lane} initial={snap.ok ? snap.value : null} embedded />
      </DashboardPane>
    </WorkShell>
  );
}
