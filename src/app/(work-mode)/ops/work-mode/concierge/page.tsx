import { requireUser } from "@/lib/auth/session";
import { ConciergePane } from "@/components/work-mode/concierge-pane";
import { WorkShell } from "@/components/work-mode/shell";

export const dynamic = "force-dynamic";

/** The Concierge: the owner's one chat above the lanes, with its own hub console. */
export default async function WorkModeConcierge() {
  await requireUser();
  return (
    <WorkShell lane="concierge" board={null} activeView="concierge">
      <ConciergePane />
    </WorkShell>
  );
}
