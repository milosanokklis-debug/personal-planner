import { requireUser } from "@/lib/auth/session";
import { notFound } from "next/navigation";
import { ProjectPane } from "@/components/work-mode/project-pane";
import { HubFailure } from "@/components/work-mode/controls";
import { WorkShell } from "@/components/work-mode/shell";
import { withHub } from "@/lib/ops/hub";
import { fetchProjectPage } from "@/lib/ops/projects";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** One project; the lane is the project's own. */
export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const { id } = await params;
  const { closed } = await searchParams; // set by the board's Close project
  const r = await withHub((c, send) => fetchProjectPage(c, id, send));
  if (!r.ok && r.reason === "hub_error" && r.status === 404) notFound();
  const lane = r.ok ? r.value.project.lane : await pageLane(searchParams);
  const side = await sidebarBoard(lane);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeProject={id}>
      {r.ok ? <ProjectPane initial={r.value} justClosed={closed === "1" && r.value.project.state === "archived"} /> : <div className="px-4 py-5 md:px-6"><HubFailure text={FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
