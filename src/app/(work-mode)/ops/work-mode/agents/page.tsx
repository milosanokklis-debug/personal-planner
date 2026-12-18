import { requireUser } from "@/lib/auth/session";
import { AgentsPane } from "@/components/work-mode/agents-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { plannerEnabled } from "@/lib/planner-flag";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function AgentsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="agents">
      <AgentsPane lane={lane} plannerOn={plannerEnabled()} />
    </WorkShell>
  );
}
