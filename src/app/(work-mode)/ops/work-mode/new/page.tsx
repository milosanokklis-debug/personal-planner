import { requireUser } from "@/lib/auth/session";
import { NewJobForm } from "@/components/work-mode/new-job-form";
import { WorkShell } from "@/components/work-mode/shell";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function NewJobPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="new">
      <div className="h-full overflow-y-auto">
        <NewJobForm lane={lane} repos={side.board?.repos.map((r) => r.repo) ?? []} />
      </div>
    </WorkShell>
  );
}
