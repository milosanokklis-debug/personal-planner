import { requireUser } from "@/lib/auth/session";
import { RepoPane } from "@/components/work-mode/repo-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";
import { slugToRepo } from "@/lib/ops/work-mode-stats";

export const dynamic = "force-dynamic";

/** One repo of the lane (segment owner~name). */
export default async function RepoPage({ params, searchParams }: { params: Promise<{ repo: string }>; searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const repo = slugToRepo((await params).repo);
  const side = await sidebarBoard(lane);
  const row = repo ? side.board?.repos.find((r) => r.repo === repo) : undefined;
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeRepo={repo ?? undefined}>
      {row ? (
        <RepoPane lane={lane} repo={row} />
      ) : (
        <p className="px-4 py-5 text-[13px] text-wm-subtle md:px-6">{side.board ? `No jobs for ${repo ?? "this repo"} in the ${lane} lane.` : side.boardError}</p>
      )}
    </WorkShell>
  );
}
