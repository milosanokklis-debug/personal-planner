import type { Db } from "@/lib/db";
import { createGoal, updateGoal } from "@/lib/goals";
import { validateGoalInput } from "@/lib/goals/schema";
import { upsertSourceTodo } from "@/lib/todos/store";
import { proposeMemories, userTimezone } from "@/lib/memory";
import { zonedToUtc } from "@/lib/planner/slots";
import { safeWebUrl } from "./store";
import type { DocItem, DocumentRow } from "./types";

export type Target = { targetKind: string | null; targetId: string | null };
type P = Record<string, unknown>;

function must<T>(v: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!v.ok) throw new Error(v.error);
  return v.value;
}

const from = (doc: DocumentRow) => `From ${doc.title}`;
const notesOf = (doc: DocumentRow, extra?: unknown) =>
  `From doc: ${doc.title}${typeof extra === "string" && extra ? `\n${extra}` : ""}`.slice(0, 1000);

function goalBody(item: DocItem, doc: DocumentRow): P {
  const p = item.payload as P;
  if (item.kind === "goal") return { kind: p.goal_kind, title: p.title, notes: notesOf(doc, p.notes), deadline: p.deadline ?? null };
  if (item.kind === "scholarship") {
    const amount = typeof p.amount === "string" && p.amount ? `Amount: ${p.amount}` : undefined;
    return { kind: "other", title: p.title, notes: notesOf(doc, amount), deadline: p.deadline };
  }
  return { kind: "other", title: p.title, notes: notesOf(doc), frequency: p.frequency, duration_min: p.duration_min };
}

/** 23:59 local on a YYYY-MM-DD date in tz, as a UTC ISO string; null for a bad date. */
function endOfDay(date: unknown, tz: string): string | null {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return null;
  return new Date(zonedToUtc(date, "23:59", tz)).toISOString();
}

function saveTodo(db: Db, userId: string, doc: DocumentRow, ref: string, p: P, goalId: string | null): string {
  const title = typeof p.title === "string" ? p.title.trim().slice(0, 200) : "";
  if (!title) throw new Error("title required");
  const est = typeof p.estimate_min === "number" && Number.isInteger(p.estimate_min) && p.estimate_min > 0 ? p.estimate_min : 60;
  const dueAt = endOfDay(p.due, userTimezone(db, userId));
  const id = upsertSourceTodo(db, userId, { source: "agent", sourceRef: ref, title, dueAt: dueAt ?? undefined, estimateMin: est });
  db.prepare("UPDATE todos SET due_at=?, due=?, goal_id=?, link_url=?, explainer=?, estimate_min=? WHERE id=? AND user_id=?")
    .run(dueAt, dueAt && typeof p.due === "string" ? p.due : null, goalId, safeWebUrl(doc.web_url), from(doc), est, id, userId);
  return id;
}

function milestones(db: Db, userId: string, doc: DocumentRow, key: string, p: P, goalId: string): void {
  const list = (p.milestones as P[] | undefined) ?? [];
  const prefix = `${doc.id}:${key}:`;
  const keep = list.map((_, n) => `${prefix}${n}`);
  const old = db.prepare("SELECT id, source_ref, done_at FROM todos WHERE user_id=? AND source='agent' AND source_ref LIKE ? ESCAPE '\\'")
    .all(userId, `${prefix.replace(/[%_\\]/g, "\\$&")}%`) as { id: string; source_ref: string; done_at: string | null }[];
  for (const o of old) if (!o.done_at && !keep.includes(o.source_ref)) db.prepare("DELETE FROM todos WHERE id=? AND user_id=?").run(o.id, userId);
  list.forEach((m, n) => {
    if (old.some((o) => o.source_ref === `${prefix}${n}` && o.done_at)) return;
    saveTodo(db, userId, doc, `${prefix}${n}`, m, goalId);
  });
}

export function applyItem(db: Db, userId: string, item: DocItem, doc: DocumentRow, prevTarget?: Target | null): Target {
  const p = item.payload as P;
  const prev = prevTarget ?? null;
  switch (item.kind) {
    case "goal":
    case "scholarship":
    case "commitment": {
      const body = must(validateGoalInput(goalBody(item, doc)));
      let id = prev?.targetKind === "goal" ? prev.targetId! : null;
      if (!id || !updateGoal(db, userId, id, body)) id = createGoal(db, userId, body).id;
      if (item.kind === "scholarship") milestones(db, userId, doc, item.key, p, id);
      return { targetKind: "goal", targetId: id };
    }
    case "todo": {
      return { targetKind: "todo", targetId: saveTodo(db, userId, doc, `${doc.id}:${item.key}`, p, null) };
    }
    case "profile_fact": {
      const r = proposeMemories(db, userId, [{ kind: "preference", content: String(p.text) }]);
      if (!r.ok) throw new Error(r.error);
      return { targetKind: "memory", targetId: null };
    }
  }
}

export function retractItem(db: Db, userId: string, target: Target): void {
  if (!target.targetId) return;
  if (target.targetKind === "goal") {
    updateGoal(db, userId, target.targetId, { active: 0 });
    const it = db.prepare(
      `SELECT i.document_id, i.key FROM doc_items i JOIN documents d ON d.id=i.document_id
       WHERE i.target_kind='goal' AND i.target_id=? AND d.user_id=? ORDER BY i.rowid DESC LIMIT 1`,
    ).get(target.targetId, userId) as { document_id: string; key: string } | undefined;
    if (it) {
      const prefix = `${it.document_id}:${it.key}:`.replace(/[%_\\]/g, "\\$&");
      db.prepare("DELETE FROM todos WHERE user_id=? AND source='agent' AND source_ref LIKE ? ESCAPE '\\' AND done_at IS NULL AND goal_id=?")
        .run(userId, `${prefix}%`, target.targetId);
    }
  }
  else if (target.targetKind === "todo")
    db.prepare("DELETE FROM todos WHERE id=? AND user_id=? AND done_at IS NULL").run(target.targetId, userId);
}
