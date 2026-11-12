import type { Db } from "@/lib/db";
import { createGoal, updateGoal } from "@/lib/goals";
import { validateGoalInput } from "@/lib/goals/schema";
import { createTodo, validateTodoInput } from "@/lib/todos";
import { proposeMemories } from "@/lib/memory";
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

const todoBody = (doc: DocumentRow, title: unknown, due: unknown, goalId: string | null): P => ({
  title, due: due ?? null, goal_id: goalId, link_url: doc.web_url, explainer: from(doc),
});

function milestones(db: Db, userId: string, doc: DocumentRow, p: P, goalId: string): void {
  const done = db.prepare("SELECT title, due FROM todos WHERE goal_id=? AND user_id=? AND done_at IS NOT NULL").all(goalId, userId) as { title: string; due: string | null }[];
  for (const m of (p.milestones as P[] | undefined) ?? []) {
    if (done.some((d) => d.title === m.title && d.due === (m.due ?? null))) continue;
    const t = createTodo(db, userId, must(validateTodoInput(todoBody(doc, m.title, m.due, goalId))));
    if (!t) throw new Error("goal not found");
  }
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
      if (id && updateGoal(db, userId, id, body)) {
        if (item.kind === "scholarship")
          db.prepare("DELETE FROM todos WHERE goal_id=? AND user_id=? AND done_at IS NULL AND link_url=?").run(id, userId, doc.web_url);
      } else {
        id = createGoal(db, userId, body).id;
      }
      if (item.kind === "scholarship") milestones(db, userId, doc, p, id);
      return { targetKind: "goal", targetId: id };
    }
    case "todo": {
      const v = must(validateTodoInput(todoBody(doc, p.title, p.due, null)));
      if (prev?.targetKind === "todo") {
        const r = db.prepare("UPDATE todos SET title=?, due=?, explainer=?, link_url=? WHERE id=? AND user_id=?")
          .run(v.title, v.due, v.explainer, v.link_url, prev.targetId, userId);
        if (r.changes) return { targetKind: "todo", targetId: prev.targetId };
      }
      const t = createTodo(db, userId, v);
      return { targetKind: "todo", targetId: t!.id };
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
  if (target.targetKind === "goal") updateGoal(db, userId, target.targetId, { active: 0 });
  else if (target.targetKind === "todo")
    db.prepare("DELETE FROM todos WHERE id=? AND user_id=? AND done_at IS NULL").run(target.targetId, userId);
}
