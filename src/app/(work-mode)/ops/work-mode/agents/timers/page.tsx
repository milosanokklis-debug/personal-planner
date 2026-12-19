import { requireUser } from "@/lib/auth/session";
import { TimerAgentsPane } from "@/components/work-mode/timer-agents-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import { listTimerAgents } from "@/lib/ops/timer-agents";
import { opsOwnerId } from "@/lib/ops/owner";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function TimerAgentsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const lane = await pageLane(searchParams);
  const owner = user.id === opsOwnerId(getDb());
  const [side, r] = await Promise.all([sidebarBoard(lane), owner ? listTimerAgents() : null]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="agents">
      {!r ? <p role="alert" className="px-4 py-5 text-[13px] text-wm-amber md:px-6">Only the owner can see and change the timer agents.</p>
        : r.ok ? <TimerAgentsPane initial={r.value} />
        : <p role="alert" className="px-4 py-5 text-[13px] text-wm-amber md:px-6">{FAILURE_TEXT[r.reason]}</p>}
    </WorkShell>
  );
}
