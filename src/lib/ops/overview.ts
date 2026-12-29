import type { HubFailure } from "./hub";
import { cached, notFound } from "./kanban";
import type { OverviewData } from "./overview-shape";

/** Every board of the three lanes, from the Kanban page's 30 s read. Server only. */
export async function loadOverview(): Promise<{ ok: true; value: OverviewData } | { ok: false; reason: "old_hub" } | HubFailure> {
  const list = cached("boards", (c) => c.listBoards());
  const boards = await list.value;
  if (!boards.ok) return notFound(boards) ? { ok: false, reason: "old_hub" } : boards;
  return { ok: true, value: { boards: boards.value, readAt: new Date(list.at).toISOString() } };
}
