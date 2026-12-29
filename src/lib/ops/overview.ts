import { loadEtas } from "./etas";
import { withHub, type HubFailure } from "./hub";
import { gatedJobs } from "./jobs-gate";
import { cached, notFound } from "./kanban";
import type { OverviewData } from "./overview-shape";

/** Every board of the three lanes, from the Kanban page's 30 s read. Server only. */
export async function loadOverview(): Promise<{ ok: true; value: OverviewData } | { ok: false; reason: "old_hub" } | HubFailure> {
  const list = cached("boards", (c) => c.listBoards());
  // Resource budget: GET /projects at most every 30 s while the page is open, 960 reads in 8 visible hours, shared by its tabs.
  const projects = cached("projects", (c) => c.listProjects());
  const [boards, etas] = await Promise.all([list.value, withHub(async (c) => {
    const [jobs, read] = await Promise.all([gatedJobs(c), projects.value]);
    if (!read.ok) console.warn(`overview: projects not read, their ETAs are left out: ${read.reason}`);
    return loadEtas(c, jobs, read.ok ? read.value : []);
  })]);
  if (!boards.ok) return notFound(boards) ? { ok: false, reason: "old_hub" } : boards;
  return { ok: true, value: { boards: boards.value, readAt: new Date(list.at).toISOString(), ...(etas.ok ? { etas: etas.value } : {}) } };
}
