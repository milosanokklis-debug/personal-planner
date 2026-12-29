import { HubFailure } from "@/components/work-mode/controls";
import { LanePmLogPane } from "@/components/work-mode/pm-log";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { loadLanePmLog } from "@/lib/ops/pm-chat";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The PM logs of every board of one lane, together. */
export default async function LanePmLogPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  const [side, r] = await Promise.all([sidebarBoard(lane), loadLanePmLog(lane, {})]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="kanban">
      {r.ok ? <LanePmLogPane key={lane} initial={r.value} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={r.reason === "old_hub" ? "The hub needs an update before the PM logs work." : r.reason === "no_board" ? "This lane has no boards." : FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
