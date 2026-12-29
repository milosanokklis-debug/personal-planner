import { HubFailure } from "@/components/work-mode/controls";
import { OverviewPane } from "@/components/work-mode/overview-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { laneMarks } from "@/lib/ops/checks";
import { loadOverview } from "@/lib/ops/overview";
import { FAILURE_TEXT } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** Every board of the three lanes; above the lanes, like the Concierge. */
export default async function OverviewPage() {
  await requireUser();
  const [r, { nav }] = await Promise.all([loadOverview(), laneMarks("work")]);
  return (
    <WorkShell lane="concierge" board={null} marks={{ nav, checked: [], openTodos: null }} activeView="overview">
      {r.ok ? <OverviewPane initial={r.value} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={r.reason === "old_hub" ? "The hub needs an update before the overview works." : FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
