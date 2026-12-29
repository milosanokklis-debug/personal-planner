import { requireUser } from "@/lib/auth/session";
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { withHub } from "@/lib/ops/hub";
import { loadDefaultMode } from "@/lib/ops/managed-mode";
import { fetchLaneProjects } from "@/lib/ops/projects";
import { FAILURE_TEXT, pageLabelFilter, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const [side, r, defaultMode] = await Promise.all([sidebarBoard(lane), withHub((c) => fetchLaneProjects(c, lane)), loadDefaultMode()]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="projects">
      {r.ok ? <ProjectsPane initial={r.value} labels={await pageLabelFilter()} defaultMode={defaultMode} /> : <p role="alert" className="px-4 py-5 text-[13px] text-wm-amber md:px-6">{FAILURE_TEXT[r.reason]}</p>}
    </WorkShell>
  );
}
