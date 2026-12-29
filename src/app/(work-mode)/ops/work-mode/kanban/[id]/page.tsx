import { HubFailure } from "@/components/work-mode/controls";
import { KanbanPane, NoSuchBoard } from "@/components/work-mode/kanban-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { withHub } from "@/lib/ops/hub";
import { loadKanban } from "@/lib/ops/kanban";
import { planOf, waitsForReview } from "@/lib/ops/plan-approval";
import { FAILURE_TEXT, pageLane, pageOpenColumns, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The plan that waits for the owner; read with the page only, never polled. */
async function loadPlan(id: string) {
  const r = await withHub((c) => c.getProject(id));
  return r.ok ? planOf(r.value) : "failed";
}

/** One Kanban board by its id; the lane is the board's own. */
export default async function KanbanBoardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const { id } = await params;
  const r = await loadKanban(id);
  const lane = r.ok ? r.value.board.board.lane : await pageLane(searchParams);
  const [side, plan] = await Promise.all([sidebarBoard(lane), r.ok && waitsForReview(r.value.board.board) ? loadPlan(id) : null]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="kanban">
      {r.ok ? <KanbanPane key={id} initial={r.value} plan={plan} openColumns={await pageOpenColumns()} />
        : r.reason === "no_board" ? <NoSuchBoard boards={r.boards.filter((b) => b.lane === lane)} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={r.reason === "old_hub" ? "The hub needs an update before the Kanban boards work." : FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
