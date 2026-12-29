import type { BoardOverview, Drive } from "@ops-hub/client";
import { loadEtas } from "./etas";
import { withHub, type HubFailure } from "./hub";
import type { Job } from "./job-state";
import { gatedJobs } from "./jobs-gate";
import { cached, notFound } from "./kanban";
import type { OverviewData } from "./overview-shape";
import type { EtaProject } from "./project-eta";

/** shortcut: hub v3.120 fields the vendored client 0.67.0 does not type, drop when client 0.68.0 is vendored. Absent from an older hub. */
type ListedBoard = BoardOverview & { drive?: Drive | null; updated_at?: string | null; verify_requested_at?: string | null };

/** The project behind a board as GET /projects would give it, its estimate from its newest plan job. */
function projectOf(b: ListedBoard, jobs: Job[]): EtaProject[] {
  if (!b.state || !b.drive || !b.updated_at || !b.progress.sections) return [];
  const [plan] = jobs.filter((j) => j.project_id === b.id && j.project_role === "plan")
    .sort((x, y) => (y.created_at ?? "").localeCompare(x.created_at ?? "") || y.id.localeCompare(x.id));
  return [{
    id: b.id, lane: b.lane, state: b.state, drive: b.drive, updated_at: b.updated_at, verify_requested_at: b.verify_requested_at,
    estimate: plan?.estimate, sections: b.progress.sections as EtaProject["sections"],
  }];
}

/** Every board of the three lanes, from the Kanban page's 30 s read. Server only. */
export async function loadOverview(): Promise<{ ok: true; value: OverviewData } | { ok: false; reason: "old_hub" } | HubFailure> {
  const list = cached("boards", (c) => c.listBoards());
  const [boards, etas] = await Promise.all([list.value, withHub(async (c) => {
    const [jobs, read] = await Promise.all([gatedJobs(c), list.value]);
    return loadEtas(c, jobs, read.ok ? read.value.flatMap((b) => projectOf(b, jobs)) : []);
  })]);
  if (!boards.ok) return notFound(boards) ? { ok: false, reason: "old_hub" } : boards;
  return { ok: true, value: { boards: boards.value, readAt: new Date(list.at).toISOString(), ...(etas.ok ? { etas: etas.value } : {}) } };
}
