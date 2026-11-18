import type { Db } from "@/lib/db";
import { loadSettings } from "./context";
import { localDate } from "./slots";

type Row = { id: string; title: string; start: string; end: string; source: string; status: string };
export type Edited = { days: string[]; id: string; row: { id: string; title: string; start: string; end: string }; prev: { start: string; end: string } };

const own = (db: Db, userId: string, id: string) =>
  db.prepare(`SELECT id, title, "start", "end", source, status FROM planned_sessions WHERE id = ? AND user_id = ?`).get(id, userId) as Row | undefined;

const daysOf = (db: Db, userId: string, ...iso: string[]) => {
  const tz = loadSettings(db, userId).tz;
  return [...new Set(iso.map((t) => localDate(Date.parse(t), tz)))].sort();
};

/** Move/rename a planned session; it becomes the user's own, locked block. Unknown ids and tombstones give null; "conflict" = done/missed, left untouched. */
export function applyEdit(db: Db, userId: string, id: string, e: { start: string; end: string; title?: string }): Edited | "conflict" | null {
  const r = own(db, userId, id);
  if (!r || r.status === "skipped") return null;
  if (r.status !== "planned") return "conflict";
  db.prepare(
    `UPDATE planned_sessions SET "start" = ?, "end" = ?, title = COALESCE(?, title), locked = 1, source = 'user', updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(e.start, e.end, e.title ?? null, new Date().toISOString(), id, userId);
  return { id, days: daysOf(db, userId, r.start, e.start), row: { id, title: e.title ?? r.title, start: e.start, end: e.end }, prev: { start: r.start, end: r.end } };
}

/**
 * Tombstone a planned block (skipped + locked, keeps its slot). For a source='user' block the caller writes the calendar
 * (which deletes the event of a skipped row), then calls purgeUserBlock to drop the row. null = not found or already a tombstone; "conflict" = done/missed, left untouched.
 */
export function applyDelete(db: Db, userId: string, id: string): Edited | "conflict" | null {
  const r = own(db, userId, id);
  if (!r || r.status === "skipped") return null;
  if (r.status !== "planned") return "conflict";
  db.prepare("UPDATE planned_sessions SET status = 'skipped', locked = 1, updated_at = ? WHERE id = ? AND user_id = ?").run(new Date().toISOString(), id, userId);
  return { id, days: daysOf(db, userId, r.start), row: { id, title: r.title, start: r.start, end: r.end }, prev: { start: r.start, end: r.end } };
}

/** Drop a user block row once its Planner event is deleted (only a skipped source=user row). */
export function purgeUserBlock(db: Db, userId: string, id: string) {
  db.prepare("DELETE FROM planned_sessions WHERE id = ? AND user_id = ? AND source = 'user' AND status = 'skipped'").run(id, userId);
}
