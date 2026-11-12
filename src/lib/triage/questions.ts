import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type QuestionKind = "event" | "email" | "estimate" | "overflow" | "commitment" | "other";
export type QuestionInput = { kind: QuestionKind; refType: string; refId: string; prompt: string; options?: string[]; affectedDates?: string[] };
export type Question = {
  id: string; user_id: string; kind: QuestionKind; ref_type: string; ref_id: string; prompt: string;
  status: "open" | "answered" | "dismissed"; answer: string | null; answer_text: string | null; answered_at: string | null;
};

const get = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT * FROM questions WHERE id=? AND user_id=?").get(id, userId) as Question | undefined;

export function createQuestion(db: Db, userId: string, q: QuestionInput): Question | undefined {
  db.prepare(
    `INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,options,affected_dates)
     VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,kind,ref_type,ref_id) WHERE status='open' DO NOTHING`,
  ).run(randomUUID(), userId, q.kind, q.refType, q.refId, q.prompt,
    q.options ? JSON.stringify(q.options) : null, q.affectedDates ? JSON.stringify(q.affectedDates) : null);
  return db.prepare("SELECT * FROM questions WHERE user_id=? AND kind=? AND ref_type=? AND ref_id=? AND status='open'")
    .get(userId, q.kind, q.refType, q.refId) as Question | undefined;
}
export function listQuestions(db: Db, userId: string, status?: Question["status"]): Question[] {
  return (status
    ? db.prepare("SELECT * FROM questions WHERE user_id=? AND status=? ORDER BY rowid").all(userId, status)
    : db.prepare("SELECT * FROM questions WHERE user_id=? ORDER BY rowid").all(userId)) as Question[];
}
export function answerQuestion(db: Db, userId: string, id: string, answer: string, text?: string): Question | undefined {
  const r = db.prepare(
    `UPDATE questions SET status='answered', answer=?, answer_text=?, answered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id=? AND user_id=? AND status='open'`,
  ).run(answer, text ?? null, id, userId);
  return r.changes ? get(db, userId, id) : undefined;
}
export function countOpenQuestions(db: Db, userId: string): number {
  return (db.prepare("SELECT count(*) n FROM questions WHERE user_id=? AND status='open'").get(userId) as { n: number }).n;
}
