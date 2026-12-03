import { requireUser } from "@/lib/auth/session";
import { notFound } from "next/navigation";
import { JobPane } from "@/components/work-mode/job-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { withHub } from "@/lib/ops/hub";
import { loadJobView } from "@/lib/ops/work-mode-board";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** One job; the lane is the job's own. */
export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const { id } = await params;
  const r = await withHub((c) => loadJobView(c, id));
  if (!r.ok && r.reason === "hub_error" && r.status === 404) notFound();
  const lane = r.ok ? r.value.lane : await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeRepo={r.ok ? r.value.repo : undefined} activeJob={id}>
      {r.ok ? <JobPane initial={r.value} /> : <p className="px-4 py-5 text-[13px] text-wm-amber md:px-6">{FAILURE_TEXT[r.reason]}</p>}
    </WorkShell>
  );
}
