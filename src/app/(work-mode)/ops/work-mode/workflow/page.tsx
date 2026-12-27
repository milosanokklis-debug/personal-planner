import { requireUser } from "@/lib/auth/session";
import { WorkShell } from "@/components/work-mode/shell";
import { WorkflowPane } from "@/components/work-mode/workflow-pane";
import type { SearchParams } from "@/lib/ops/work-mode-page";
import { loadWorkflow } from "@/lib/ops/workflow";

export const dynamic = "force-dynamic";

/** How a request becomes finished work: setup information from ops-controller, so the page reads nothing from the hub. */
export default async function WorkflowPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const [{ view }, views] = await Promise.all([searchParams, loadWorkflow()]);
  return (
    <WorkShell lane="concierge" board={null} activeView="workflow">
      <WorkflowPane views={views} initialView={view === "managed" ? "managed" : "today"} />
    </WorkShell>
  );
}
