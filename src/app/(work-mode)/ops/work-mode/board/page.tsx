import { requireUser } from "@/lib/auth/session";
import { BoardPane } from "@/components/work-mode/board-pane";
import { HubFailure } from "@/components/work-mode/controls";
import { WorkShell } from "@/components/work-mode/shell";
import { loadHubRepos } from "@/lib/ops/hub-repos";
import { loadOverview, overviewFailureText, parsePeriod } from "@/lib/ops/work-mode-overview";
import { FAILURE_TEXT, pageLabelFilter, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";
import { REPO_RE } from "@/lib/ops/work-mode-stats";

export const dynamic = "force-dynamic";

export default async function BoardPage({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const q = await searchParams;
  const period = parsePeriod(q.period);
  const routine = q.routine === "1";
  const labels = await pageLabelFilter();
  const [side, r, hub] = await Promise.all([sidebarBoard(lane), loadOverview(lane, { period, routine, labels }), lane === "hub" ? loadHubRepos() : null]);
  const known = [...(side.board?.repos.map((x) => x.repo) ?? []), ...(r.ok ? r.value.cards.flatMap((c) => c.repo ?? []) : [])];
  const repos = hub ? (hub.ok ? hub.value.repos : null) : [...new Set(known.filter((x) => REPO_RE.test(x)))].sort();
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="board">
      {r.ok ? <BoardPane overview={r.value} period={period} routine={routine} repos={repos} />
        : <div className="px-4 py-5 md:px-6"><HubFailure text={overviewFailureText(r) ?? FAILURE_TEXT[r.reason]} /></div>}
    </WorkShell>
  );
}
