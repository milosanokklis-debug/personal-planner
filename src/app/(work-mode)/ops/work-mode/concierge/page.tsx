import { requireUser } from "@/lib/auth/session";
import { ConciergePane } from "@/components/work-mode/concierge-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { laneMarks } from "@/lib/ops/checks";

export const dynamic = "force-dynamic";

/** The Concierge: the owner's one chat above the lanes, with its own hub console. */
export default async function WorkModeConcierge() {
  await requireUser();
  // Above the lanes there are no marks and no count; any lane tells whether the hub has checks.
  const { nav } = await laneMarks("work");
  return (
    <WorkShell lane="concierge" board={null} marks={{ nav, checked: [], openTodos: null }} activeView="concierge">
      <ConciergePane />
    </WorkShell>
  );
}
