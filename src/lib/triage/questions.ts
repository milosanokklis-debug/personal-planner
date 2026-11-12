import { createHash, randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export const QUESTION_KINDS = ["event", "email", "estimate", "overflow", "commitment", "other"] as const;
type QuestionKind = (typeof QUESTION_KINDS)[number];
type QuestionInput = { kind: QuestionKind; refType: string; refId: string; prompt: string; options?: string[]; affectedDates?: string[]; itemHash?: string | null };
type Question = {
  id: string; user_id: string; kind: QuestionKind; ref_type: string; ref_id: string; prompt: string;
  status: "open" | "answered" | "dismissed"; answer: string | null; answer_text: string | null; answered_at: string | null;
};

const get = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT * FROM questions WHERE id=? AND user_id=?").get(id, userId) as Question | undefined;

export function createQuestion(db: Db, userId: string, q: QuestionInput): Question | undefined {
  db.prepare(
    `INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,options,affected_dates,item_hash)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,kind,ref_type,ref_id) WHERE status='open' DO NOTHING`,
  ).run(randomUUID(), userId, q.kind, q.refType, q.refId, q.prompt,
    q.options ? JSON.stringify(q.options) : null, q.affectedDates ? JSON.stringify(q.affectedDates) : null, q.itemHash ?? null);
  return db.prepare("SELECT * FROM questions WHERE user_id=? AND kind=? AND ref_type=? AND ref_id=? AND status='open'")
    .get(userId, q.kind, q.refType, q.refId) as Question | undefined;
}
export function listQuestions(db: Db, userId: string, status?: Question["status"]): Question[] {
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
  return (db.prepare("SELECT count(*) n FROM questions WHERE user_id=? AND status='open'").get(userId) as { n: number }).n;
}
