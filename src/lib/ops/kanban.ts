import { type HubFailure, type HubResult, type PersonClient, withHub } from "./hub";
import type { KanbanData } from "./kanban-shape";

/** The Kanban page's reads of the hub's boards (hub v3.104), shared by the page and its route, and the cache the overview reads the boards from. Server only. */

// Resource budget (ops-hub budget/d1-budget.json): the open page polls every 30 s, not while hidden. In 8 visible hours:
// GET /boards at most 960 reads a day (the overview page shares them), GET /boards/:id at most 960 a day per watched board. About 20 priority POSTs a
// day each drop the whole cache: up to 20 reads more of the list and of each watched board. A failed read is not kept,
// so a retry or another tab reads again.
const EVERY_MS = 30_000;
type Entry = { at: number; value: Promise<HubResult<unknown>> };
// On globalThis: Next bundles each route and page apart, and the priority route must drop the page's cached boards too.
const g = globalThis as unknown as { __opsKanban?: Map<string, Entry> };
const cache = (g.__opsKanban ??= new Map());

/** Dropping an entry also drops a read still under way: its answer goes to who asked, never back into the cache. */
export const clearKanban = () => cache.clear();
export const dropCached = (key: string) => void cache.delete(key);
export function dropCachedUnder(prefix: string) {
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
}

/** One hub read kept for 30 s, shared by who asks for the same `key`. */
export function cached<T>(key: string, read: (c: PersonClient) => Promise<T>): { at: number; value: Promise<HubResult<T>> } {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < EVERY_MS) return hit as { at: number; value: Promise<HubResult<T>> };
  for (const [k, e] of cache) if (Date.now() - e.at >= EVERY_MS) cache.delete(k); // a PM log's keys grow with it
  const entry = { at: Date.now(), value: withHub(read) };
  cache.set(key, entry);
  const drop = () => {
    if (cache.get(key) === entry) cache.delete(key);
  };
  entry.value.then((r) => r.ok || drop(), drop);
  return entry;
}

export type KanbanResult =
  | { ok: true; value: KanbanData }
  | { ok: false; reason: "old_hub" }
  | { ok: false; reason: "no_board"; boards: KanbanData["boards"] }
  | HubFailure;

export const notFound = (r: HubResult<unknown>) => !r.ok && r.reason === "hub_error" && r.status === 404;

/** One board with the boards of its lane; for an unknown board, the boards of every lane. */
export async function loadKanban(id: string): Promise<KanbanResult> {
  const list = cached("boards", (c) => c.listBoards());
  const one = cached(`board:${id}`, (c) => c.getBoard(id));
  const [boards, board] = await Promise.all([list.value, one.value]);
  if (!boards.ok) return notFound(boards) ? { ok: false, reason: "old_hub" } : boards;
  if (!board.ok) return notFound(board) ? { ok: false, reason: "no_board", boards: boards.value } : board;
  // Filtered after the read: the overview shares the kept list of every lane.
  const lane = boards.value.filter((b) => b.lane === board.value.board.lane);
  return { ok: true, value: { board: board.value, boards: lane, readAt: new Date(Math.min(list.at, one.at)).toISOString() } };
}
