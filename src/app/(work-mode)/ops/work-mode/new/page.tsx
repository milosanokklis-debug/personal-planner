import { requireUser } from "@/lib/auth/session";
import { NewJobForm } from "@/components/work-mode/new-job-form";
import { WorkShell } from "@/components/work-mode/shell";
import { isTalkAgent } from "@/lib/ops/agents";
import { loadHubRepos } from "@/lib/ops/hub-repos";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function NewJobPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const { agent } = await searchParams;
  const [side, hub] = await Promise.all([sidebarBoard(lane), lane === "hub" ? loadHubRepos() : null]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="new">
      <div className="h-full overflow-y-auto">
        <NewJobForm lane={lane} repos={hub ? (hub.ok ? hub.value.repos : null) : side.board?.repos.map((r) => r.repo) ?? []} restrictRepos={hub !== null} agent={isTalkAgent(agent) ? agent : undefined} />
      </div>
    </WorkShell>
  );
}
