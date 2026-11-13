import { createHash, randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { loadSettings } from "@/lib/planner/context";
import { localDate } from "@/lib/planner/slots";
import { reuseForOpen } from "./reuse";

export const QUESTION_KINDS = ["event", "email", "estimate", "overflow", "commitment", "other"] as const;
type QuestionKind = (typeof QUESTION_KINDS)[number];
type QuestionInput = { kind: QuestionKind; refType: string; refId: string; prompt: string; options?: string[]; affectedDates?: string[]; itemHash?: string | null };
type Question = {
  id: string; user_id: string; kind: QuestionKind; ref_type: string; ref_id: string; prompt: string;
  status: "open" | "answered" | "dismissed"; answer: string | null; answer_text: string | null; answered_at: string | null;
};

const get = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT * FROM questions WHERE id=? AND user_id=?").get(id, userId) as Question | undefined;

export function createQuestion(db: Db, userId: string, q: QuestionInput, nowMs = Date.now()): Question | undefined {
  if (isStaleQuestion(db, userId, q, nowMs)) return undefined;
  db.prepare(
    `INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,options,affected_dates,item_hash)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,kind,ref_type,ref_id) WHERE status='open' DO NOTHING`,
  ).run(randomUUID(), userId, q.kind, q.refType, q.refId, q.prompt,
    q.options ? JSON.stringify(q.options) : null, q.affectedDates ? JSON.stringify(q.affectedDates) : null, q.itemHash ?? null);
  const open = db.prepare("SELECT * FROM questions WHERE user_id=? AND kind=? AND ref_type=? AND ref_id=? AND status='open'")
    .get(userId, q.kind, q.refType, q.refId) as Question | undefined;
  return open ? (reuseForOpen(db, userId, open) ?? open) : undefined;
}
/** Answers open questions covered by an earlier answer (after expiring stale ones). */
function sweepReusable(db: Db, userId: string): void {
  expireStaleQuestions(db, userId);
  const open = db.prepare("SELECT * FROM questions WHERE user_id=? AND status='open' ORDER BY rowid").all(userId) as Question[];
  for (const q of open) reuseForOpen(db, userId, q);
}
/** The oldest open question (by creation) after the reuse sweep. */
export function nextQuestion(db: Db, userId: string): Question | undefined {
  sweepReusable(db, userId);
  return db.prepare("SELECT * FROM questions WHERE user_id=? AND status='open' ORDER BY rowid LIMIT 1").get(userId) as Question | undefined;
}
/** True when the question is about something already over: the event ended, the task/todo is done and its due date has passed, or all affected dates are before today (local). */
export function isStaleQuestion(
  db: Db, userId: string, q: { refType: string; refId: string; affectedDates?: string[] | null }, nowMs = Date.now(),
): boolean {
  const ms = (s: string | null | undefined) => { const v = s ? Date.parse(s) : NaN; return Number.isNaN(v) ? null : v; };
  if (q.refType === "event") {
    const e = ms((db.prepare('SELECT "end" e FROM events WHERE id=? AND user_id=?').get(q.refId, userId) as { e: string } | undefined)?.e);
    if (e !== null && e < nowMs) return true;
  } else if (q.refType === "task" || q.refType === "todo") {
    // Only a finished todo is over; an open one stays relevant even past its due date.
    const t = db.prepare("SELECT due_at d, done_at x FROM todos WHERE id=? AND user_id=?").get(q.refId, userId) as { d: string | null; x: string | null } | undefined;
    if (t && !t.x) return false;
    const d = ms(t?.d);
    if (t?.x && d !== null && d < nowMs) return true;
  }
  if (q.affectedDates?.length) {
    const today = localDate(nowMs, loadSettings(db, userId).tz);
    if (q.affectedDates.every((d) => d < today)) return true;
  }
  return false;
}
/** Marks stale open questions dismissed/expired; returns how many. */
export function expireStaleQuestions(db: Db, userId: string, nowMs = Date.now()): number {
  const rows = db.prepare("SELECT id, ref_type, ref_id, affected_dates FROM questions WHERE user_id=? AND status='open'")
    .all(userId) as { id: string; ref_type: string; ref_id: string; affected_dates: string | null }[];
  let n = 0;
  for (const r of rows) {
    let dates: string[] | null = null;
    try { dates = r.affected_dates ? (JSON.parse(r.affected_dates) as string[]) : null; } catch { dates = null; }
    if (!isStaleQuestion(db, userId, { refType: r.ref_type, refId: r.ref_id, affectedDates: dates }, nowMs)) continue;
    n += db.prepare("UPDATE questions SET status='dismissed', answer='expired' WHERE id=? AND status='open'").run(r.id).changes;
  }
  return n;
}
export function listQuestions(db: Db, userId: string, status?: Question["status"]): Question[] {
  if (status === undefined || status === "open") sweepReusable(db, userId);
  return db.prepare("SELECT * FROM questions WHERE user_id=? AND (? IS NULL OR status=?) ORDER BY rowid")
    .all(userId, status ?? null, status ?? null) as Question[];
}
export function answerQuestion(db: Db, userId: string, id: string, answer: string, text?: string): Question | undefined {
  const r = db.prepare(
    `UPDATE questions SET status='answered', answer=?, answer_text=?, answered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id=? AND user_id=? AND status='open'`,
  ).run(answer, text ?? null, id, userId);
  return r.changes ? get(db, userId, id) : undefined;
}
/** Fingerprint of the content a question was asked about (never updated_at: syncs bump it without changes). */
export function itemHash(db: Db, userId: string, refType: string, refId: string): string | null {
  const row = (refType === "event"
    ? db.prepare('SELECT title, "start", "end" FROM events WHERE id=? AND user_id=?').get(refId, userId)
    : db.prepare("SELECT title, due_at, estimate_min FROM todos WHERE id=? AND user_id=?").get(refId, userId)) as Record<string, unknown> | undefined;
  return row ? createHash("sha1").update(JSON.stringify(Object.values(row))).digest("hex") : null;
}
/** The answer (lower-cased) to the latest answered question for a ref, unless the item's content changed since it was asked. */
export function settledAnswer(db: Db, userId: string, kind: QuestionKind, refType: string, refId: string): string | undefined {
  const r = db.prepare(
    "SELECT answer, answered_at, item_hash FROM questions WHERE user_id=? AND kind=? AND ref_type=? AND ref_id=? AND status='answered' ORDER BY answered_at DESC LIMIT 1",
  ).get(userId, kind, refType, refId) as { answer: string | null; answered_at: string | null; item_hash: string | null } | undefined;
  if (!r?.answered_at || (r.item_hash && r.item_hash !== itemHash(db, userId, refType, refId))) return undefined;
  return (r.answer ?? "").trim().toLowerCase() || "answered";
}
export function countOpenQuestions(db: Db, userId: string): number {
  expireStaleQuestions(db, userId);
  return (db.prepare("SELECT count(*) n FROM questions WHERE user_id=? AND status='open'").get(userId) as { n: number }).n;
}
