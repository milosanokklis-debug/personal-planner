import { requireUser } from "@/lib/auth/session";
import { ConciergePane } from "@/components/work-mode/concierge-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The Concierge: one chat over every lane; ?lane= is the lane a request goes to when it names none and none was used yet. */
export default async function WorkModeConcierge({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...await sidebarBoard(lane)} activeView="concierge">
      <ConciergePane lane={lane} />
    </WorkShell>
  );
}
