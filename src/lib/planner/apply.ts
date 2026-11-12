import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type { SessionRow } from "./inputs";
import type { PlacedBlock } from "./place";
import { localDate } from "./slots";

export type ApplyResult = { added: number; removed: number; kept: number };

const key = (b: { category: string | null; title: string; start: string; end: string }) =>
  `${b.category}|${b.title}|${Date.parse(b.start)}|${Date.parse(b.end)}`;

type ApplyInput = {
  blocks: PlacedBlock[];
  /** Every session overlapping the window; a placed block equal to one of these is already stored. */
  existing: SessionRow[];
  /** The only rows this run may delete (planner-owned, unlocked, planned, after the freeze). */
  replaceable: SessionRow[];
  todoIds: Set<string>;
  now: Date;
  tz: string;
  /** Only touch sessions starting on these local dates (an answered question's affected dates). */
  days?: string[];
};

/**
 * Writes the placement: keeps replaceable sessions the new plan reproduces (same id), deletes the others, inserts the
 * rest as source 'deterministic' with category, goal_id and todo_id, and points each task to-do at its first block.
 */
export function applyPlacement(db: Db, userId: string, a: ApplyInput): ApplyResult {
  const nowMs = a.now.getTime();
  const inDays = (start: string) => !a.days || a.days.includes(localDate(Date.parse(start), a.tz));
  const pool = new Map<string, string[]>();
  for (const s of a.existing) pool.set(key(s), [...(pool.get(key(s)) ?? []), s.id]);
  const kept = new Set<string>();
  const replaceableIds = new Set(a.replaceable.map((s) => s.id));
  const insert = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source,category,todo_id) VALUES(?,?,?,?,?,?,'planned',0,'deterministic',?,?)`,
  );
  const del = db.prepare(
    `DELETE FROM planned_sessions WHERE id = ? AND user_id = ? AND locked = 0 AND source IN ('agent','deterministic') AND status = 'planned' AND updated_at = ?`,
  );
  let added = 0;
  let removed = 0;
  db.transaction(() => {
    const goals = new Set((db.prepare("SELECT id FROM goals WHERE user_id = ?").all(userId) as { id: string }[]).map((g) => g.id));
    for (const b of a.blocks) {
      if (Date.parse(b.end) <= nowMs || !inDays(b.start)) continue;
      const k = key(b);
      const ids = pool.get(k) ?? [];
      const hit = ids.find((id) => replaceableIds.has(id)) ?? ids[0];
      if (hit !== undefined) {
        pool.set(k, ids.filter((id) => id !== hit));
        kept.add(hit);
        continue;
      }
      const goalId = b.ref?.startsWith("goal:") ? b.ref.slice(5) : null;
      insert.run(
        randomUUID(), userId, goalId && goals.has(goalId) ? goalId : null, b.title, b.start, b.end, b.category,
        b.category === "task" && b.ref && a.todoIds.has(b.ref) ? b.ref : null,
      );
      added++;
    }
    for (const s of a.replaceable) {
      if (kept.has(s.id) || !inDays(s.start)) continue;
      removed += del.run(s.id, userId, s.updated_at).changes;
    }
    const link = db.prepare("UPDATE todos SET session_id = ? WHERE id = ? AND user_id = ? AND (session_id IS NOT ? )");
    const first = new Map<string, string>();
    const rows = db
      .prepare(`SELECT id, todo_id FROM planned_sessions WHERE user_id = ? AND todo_id IS NOT NULL AND status != 'skipped' ORDER BY "start", id`)
      .all(userId) as { id: string; todo_id: string }[];
    for (const r of rows) if (!first.has(r.todo_id)) first.set(r.todo_id, r.id);
    for (const [todo, session] of first) link.run(session, todo, userId, session);
  })();
  return { added, removed, kept: kept.size };
}
