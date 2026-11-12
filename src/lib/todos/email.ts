import type { Db } from "@/lib/db";
import type { Extraction } from "@/lib/agent/extractor";
import { upsertSourceTodo } from "@/lib/todos/store";
import { listRules, normalizeTitle } from "@/lib/triage/store";

type Task = Extraction["tasks"][number];
type EmailRow = { id: string; sender: string | null; subject: string | null; snippet: string | null; extracted: string | null; link_url: string | null };
type Candidate = { kind: string; title: string; date: string | null; confidence: number };

const BULK_SENDER = /no-?reply|newsletter|marketing|promo|deals|offers|digest/i;
const BULK_TEXT = /unsubscribe|\d+% off|\bsale\b/i;
const SKIP_SENDER = /newsletter|marketing|promo/i;
const SKIP_TEXT = /unsubscribe|newsletter|\bpromo(tion|tional)?\b|\d+% off|\bsale\b/i;
const skipForTask = (e: { sender: string | null; subject?: string | null; snippet?: string | null }) =>
  SKIP_SENDER.test(e.sender ?? "") || SKIP_TEXT.test(`${e.subject ?? ""} ${e.snippet ?? ""}`);
/** Promotion/newsletter/automated-noise heuristic on sender and text (shared with maintenance to-dos). */
export const isPromoLike = (e: { sender: string | null; subject?: string | null; snippet?: string | null }): boolean =>
  BULK_SENDER.test(e.sender ?? "") || BULK_TEXT.test(`${e.subject ?? ""} ${e.snippet ?? ""}`);

const sameInstant = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return a === b;
  const x = Date.parse(a), y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y;
};
const day = (s: string | null) => (s ? s.slice(0, 10) : null);

/**
 * Creates email/canvas task todos. With `tasks` (extractor output) uses those; without, falls back to the
 * regex `extracted` candidates on email_items. Returns the ids of newly created todos.
 */
export function createEmailTodos(db: Db, userId: string, tasks?: Extraction["tasks"]): string[] {
  const emails = new Map((db.prepare("SELECT id, sender, subject, snippet, extracted, link_url FROM email_items WHERE user_id=?")
    .all(userId) as EmailRow[]).map((e) => [e.id, e]));
  const noise = new Set(listRules(db, userId).filter((r) => r.sender && r.class === "noise").map((r) => r.sender!.trim()));
  const muted = (e: EmailRow) => !!e.sender && noise.has(e.sender.trim());
  const list = tasks ?? fallbackTasks([...emails.values()].filter((e) => !muted(e)));
  const existing = db.prepare("SELECT source, source_ref, title, due_at FROM todos WHERE user_id=?")
    .all(userId) as { source: string; source_ref: string | null; title: string; due_at: string | null }[];
  const created: string[] = [];
  for (const t of list) {
    const email = emails.get(t.ref.split("#")[0]);
    if (email && (skipForTask(email) || muted(email))) continue;
    if (existing.some((x) => x.source === t.source && x.source_ref === t.ref)) continue;
    const title = normalizeTitle(t.title);
    const dup = existing.some((x) => {
      const xt = normalizeTitle(x.title);
      if (xt === title && sameInstant(x.due_at, t.due_at)) return true;
      return x.source === "canvas" && x.due_at !== null && t.due_at !== null && day(x.due_at) === day(t.due_at) && xt.length >= 4 && title.length >= 4 && (xt.includes(title) || title.includes(xt));
    });
    if (dup) continue;
    const id = upsertSourceTodo(db, userId, {
      source: t.source, sourceRef: t.ref, title: t.title, dueAt: t.due_at ?? undefined, estimateMin: t.estimate_min, area: t.area ?? undefined,
    });
    const link = email?.link_url ?? (t.link && /^https?:\/\//.test(t.link) ? t.link : null);
    const explainer = t.priority >= 2 ? t.explainer?.slice(0, 500) ?? null : null;
    db.prepare("UPDATE todos SET link_url=?, priority=?, explainer=? WHERE id=? AND user_id=?").run(link, t.priority, explainer, id, userId);
    existing.push({ source: t.source, source_ref: t.ref, title: t.title, due_at: t.due_at });
    created.push(id);
  }
  return created;
}

function fallbackTasks(emails: EmailRow[]): Task[] {
  const out: Task[] = [];
  for (const e of emails) {
    if (skipForTask(e) || !e.extracted) continue;
    let cands: Candidate[];
    try { cands = JSON.parse(e.extracted); } catch { continue; }
    if (!Array.isArray(cands)) continue;
    cands.forEach((c, i) => {
      if (typeof c?.title !== "string" || !c.title.trim()) return;
      out.push({
        source: "email", ref: i ? `${e.id}#${i}` : e.id, title: c.title, due_at: c.date ?? null,
        estimate_min: 30, priority: 1, area: null, explainer: null, link: null,
      });
    });
  }
  return out;
}
