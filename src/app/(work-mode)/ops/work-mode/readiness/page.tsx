import { HubFailure } from "@/components/work-mode/controls";
import { ReadinessPane } from "@/components/work-mode/readiness-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { laneMarks } from "@/lib/ops/checks";
import { loadManagedMode } from "@/lib/ops/managed-mode";
import { FAILURE_TEXT } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** Whether AI-managed mode is ready to become the main one; opened from the Overview, above the lanes like it. */
export default async function ReadinessPage() {
  await requireUser();
  const [r, { nav }] = await Promise.all([loadManagedMode(), laneMarks("work")]);
  return (
    <WorkShell lane="concierge" board={null} marks={{ nav, checked: [], openTodos: null }}>
      {r.ok ? <ReadinessPane initial={r.value} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={r.reason === "old_hub" ? "The hub needs an update before this page works." : FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
