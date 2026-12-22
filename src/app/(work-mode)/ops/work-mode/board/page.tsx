import { requireUser } from "@/lib/auth/session";
import { BoardPane } from "@/components/work-mode/board-pane";
import { HubFailure } from "@/components/work-mode/controls";
import { WorkShell } from "@/components/work-mode/shell";
import { loadOverview, overviewFailureText, parsePeriod } from "@/lib/ops/work-mode-overview";
import { FAILURE_TEXT, pageLabelFilter, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function BoardPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const q = await searchParams;
  const period = parsePeriod(q.period);
  const routine = q.routine === "1";
  const labels = await pageLabelFilter();
  const [side, r] = await Promise.all([sidebarBoard(lane), loadOverview(lane, { period, routine, labels })]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="board">
      {r.ok ? <BoardPane overview={r.value} period={period} routine={routine} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={overviewFailureText(r) ?? FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
