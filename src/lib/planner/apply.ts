import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type { SessionRow } from "./inputs";
import type { PlacedBlock } from "./place";
import { localDate } from "./slots";

export type ApplyResult = { added: number; removed: number; warnings: string[] };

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
  const stamp = new Map(a.replaceable.map((s) => [s.id, s.updated_at]));
  const insert = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source,category,todo_id,items,block_key) VALUES(?,?,?,?,?,?,'planned',0,'deterministic',?,?,?,?)`,
  );
  const del = db.prepare(
    `DELETE FROM planned_sessions WHERE id = ? AND user_id = ? AND locked = 0 AND source IN ('agent','deterministic') AND status = 'planned' AND updated_at = ?`,
  );
  const refresh = db.prepare(
    `UPDATE planned_sessions SET items = ?, block_key = ? WHERE id = ? AND user_id = ? AND locked = 0 AND source IN ('agent','deterministic') AND updated_at = ?`,
  );
  const unlink = db.prepare("UPDATE todos SET session_id = NULL WHERE id = ? AND user_id = ? AND session_id = ?");
  let added = 0;
  let removed = 0;
  let dropped = 0;
  db.transaction(() => {
    // Sessions the user created or changed since the snapshot: live, not planner-replaceable, not seen in `existing`.
    const seen = new Set(a.existing.map((s) => `${s.id}|${s.updated_at}`));
    const times = a.blocks.flatMap((b) => [Date.parse(b.start), Date.parse(b.end)]);
    const fresh = times.length
      ? (db
          .prepare(`SELECT id, "start", "end", updated_at FROM planned_sessions WHERE user_id = ? AND status != 'skipped' AND "end" > ? AND "start" < ?`)
          .all(userId, new Date(Math.min(...times)).toISOString(), new Date(Math.max(...times)).toISOString()) as { id: string; start: string; end: string; updated_at: string }[]
        ).filter((s) => !seen.has(`${s.id}|${s.updated_at}`))
      : [];
    const goals = new Set((db.prepare("SELECT id FROM goals WHERE user_id = ?").all(userId) as { id: string }[]).map((g) => g.id));
    const overlapsFresh = (b: PlacedBlock) => fresh.some((f) => Date.parse(f.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(f.end));
    // Ends of task blocks that will be dropped for overlap; their trailing free block (starting at that end) is dropped too.
    const droppedTaskEnds = new Set(
      a.blocks
        .filter((b) => b.category === "task" && Date.parse(b.end) > nowMs && inDays(b.start) && !(pool.get(key(b))?.length) && overlapsFresh(b))
        .map((b) => Date.parse(b.end)),
    );
    for (const b of a.blocks) {
      if (Date.parse(b.end) <= nowMs || !inDays(b.start)) continue;
      if (b.category === "fixed" || b.category === "soft") continue; // events are placement inputs, never stored
      const k = key(b);
      const ids = pool.get(k) ?? [];
      const hit = ids.find((id) => replaceableIds.has(id)) ?? ids[0];
      if (hit !== undefined) {
        pool.set(k, ids.filter((id) => id !== hit));
        kept.add(hit);
        if (replaceableIds.has(hit) && refresh.run(b.items?.length ? JSON.stringify(b.items) : null, b.blockKey ?? null, hit, userId, stamp.get(hit)).changes) {
          const refs = new Set((b.items ?? []).map((i) => i.ref));
          const stale = (db.prepare("SELECT id FROM todos WHERE user_id = ? AND session_id = ?").all(userId, hit) as { id: string }[]).filter((t) => !refs.has(t.id));
          for (const t of stale) unlink.run(t.id, userId, hit);
        }
        continue;
      }
      if (overlapsFresh(b) || (b.category === "free" && !b.ref && droppedTaskEnds.has(Date.parse(b.start)))) {
        dropped++;
        continue;
      }
      const goalId = b.ref?.startsWith("goal:") ? b.ref.slice(5) : null;
      insert.run(
        randomUUID(), userId, goalId && goals.has(goalId) ? goalId : null, b.title, b.start, b.end, b.category,
        b.category === "task" ? (b.items?.[0]?.ref && a.todoIds.has(b.items[0].ref) ? b.items[0].ref : b.ref && a.todoIds.has(b.ref) ? b.ref : null) : null,
        b.items?.length ? JSON.stringify(b.items) : null, b.blockKey ?? null,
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
      .prepare(`SELECT id, todo_id, items FROM planned_sessions WHERE user_id = ? AND (todo_id IS NOT NULL OR items IS NOT NULL) AND status != 'skipped' ORDER BY "start", id`)
      .all(userId) as { id: string; todo_id: string | null; items: string | null }[];
    for (const r of rows) {
      let refs: string[] = [];
      try {
        refs = (JSON.parse(r.items ?? "[]") as { ref?: string }[]).map((i) => i.ref ?? "");
      } catch {
        refs = [];
      }
      if (r.todo_id) refs.push(r.todo_id);
      for (const ref of refs) if (ref && !first.has(ref)) first.set(ref, r.id);
    }
    for (const [todo, session] of first) link.run(session, todo, userId, session);
  })();
  const warnings = dropped ? [`dropped ${dropped} planned block(s) that overlapped sessions added or changed during the run`] : [];
  return { added, removed, warnings };
}
