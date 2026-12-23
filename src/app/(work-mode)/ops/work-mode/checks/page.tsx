import { requireUser } from "@/lib/auth/session";
import { ChecksPane } from "@/components/work-mode/checks-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { loadChecks } from "@/lib/ops/checks";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** What the Taskmaster found when it tested the lane's finished jobs. */
export default async function ChecksPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const [side, r] = await Promise.all([sidebarBoard(lane), loadChecks(lane)]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="checks">
      <ChecksPane key={lane} lane={lane} initial={r.ok ? r.value : null} initialError={r.ok ? null : FAILURE_TEXT[r.reason]} />
    </WorkShell>
  );
}
