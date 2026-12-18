import { requireUser } from "@/lib/auth/session";
import { WorkShell } from "@/components/work-mode/shell";
import { TasksPane } from "@/components/work-mode/tasks-pane";
import { loadPending } from "@/lib/ops/proposals";
import { groupWorkTasks, loadPersonalTasks } from "@/lib/ops/tasks";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** Personal-lane tasks and pending invites, whatever the shell's lane. */
export default async function TasksPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  const [side, tasks, proposals] = await Promise.all([sidebarBoard(lane), loadPersonalTasks(), loadPending()]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="tasks">
      <TasksPane
        groups={tasks.ok ? groupWorkTasks(tasks.value) : []}
        tasksError={tasks.ok ? undefined : FAILURE_TEXT[tasks.reason]}
        proposals={proposals.ok ? proposals.value : []}
        proposalsError={proposals.ok ? undefined : FAILURE_TEXT[proposals.reason]}
      />
    </WorkShell>
  );
}
