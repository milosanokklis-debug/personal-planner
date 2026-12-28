import { HubFailure } from "@/components/work-mode/controls";
import { KanbanPane, NoSuchBoard } from "@/components/work-mode/kanban-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { loadKanban } from "@/lib/ops/kanban";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** One Kanban board by its id; the lane is the board's own. */
export default async function KanbanBoardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const { id } = await params;
  const r = await loadKanban(id);
  const lane = r.ok ? r.value.board.board.lane : await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="kanban">
      {r.ok ? <KanbanPane key={id} initial={r.value} />
        : r.reason === "no_board" ? <NoSuchBoard boards={r.boards} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={r.reason === "old_hub" ? "The hub needs an update before the Kanban boards work." : FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
