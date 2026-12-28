import { requireUser } from "@/lib/auth/session";
import { notFound } from "next/navigation";
import { JobPane } from "@/components/work-mode/job-pane";
import { HubFailure } from "@/components/work-mode/controls";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import { loadBranchRepairs } from "@/lib/ops/branch-repairs";
import { withHub } from "@/lib/ops/hub";
import { withJobImages } from "@/lib/ops/job-attachments";
import { opsOwnerId } from "@/lib/ops/owner";
import { loadJobView } from "@/lib/ops/work-mode-board";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** One job; the lane is the job's own. */
export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  const user = await requireUser();
  const { id } = await params;
  const [r, repairs] = await Promise.all([withHub((c) => loadJobView(c, id)), loadBranchRepairs(id)]);
  if (!r.ok && r.reason === "hub_error" && r.status === 404) notFound();
  const lane = r.ok ? r.value.lane : await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeJob={id}>
      {r.ok ? <JobPane initial={withJobImages(getDb(), user.id, r.value)} repairs={repairs} isOwner={user.id === opsOwnerId(getDb())} /> : <div className="px-4 py-5 md:px-6"><HubFailure text={FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
