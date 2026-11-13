import type { Db } from "@/lib/db";
import { ANSWER_CLASS, recurId } from "./actions";
import { applyQuestionAnswer } from "./answer";
import { normalizeTitle } from "./store";

type Q = { id?: string; kind: string; ref_type: string; ref_id: string; prompt: string };
type Answered = { kind: string; ref_type: string; ref_id: string; prompt: string; answer: string | null };
type Ev = { title: string | null; raw: string | null; calendar_id: string | null };

const isAnswer = (a: string | null): a is keyof typeof ANSWER_CLASS => !!a && Object.hasOwn(ANSWER_CLASS, a);

/** The answer of the newest answered question about the same subject, or undefined. Dismissed/expired are never reused. */
export function findReusableAnswer(
  db: Db, userId: string, q: { kind: string; refType: string; refId: string; prompt: string },
): keyof typeof ANSWER_CLASS | undefined {
  const rows = db.prepare(
    "SELECT kind, ref_type, ref_id, prompt, answer FROM questions WHERE user_id=? AND kind=? AND status='answered' ORDER BY answered_at DESC, rowid DESC",
  ).all(userId, q.kind) as Answered[];
  const evOf = (id: string) => db.prepare("SELECT title, raw, calendar_id FROM events WHERE id=? AND user_id=?").get(id, userId) as Ev | undefined;
  const senderOf = (id: string) => (db.prepare("SELECT sender FROM email_items WHERE id=? AND user_id=?").get(id, userId) as { sender: string | null } | undefined)?.sender?.trim().toLowerCase() || null;
  const me = q.refType === "event" ? evOf(q.refId) : undefined;
  const myTitle = me ? normalizeTitle(me.title ?? "") : "";
  const myRid = me ? recurId(me.raw) : null;
  const mySender = q.refType === "email" ? senderOf(q.refId) : null;
  const myPrompt = normalizeTitle(q.prompt);
  for (const r of rows) {
    if (!isAnswer(r.answer) || r.ref_type !== q.refType || r.ref_id === q.refId) continue;
    let same = false;
    if (q.refType === "event" && me) {
      const o = evOf(r.ref_id);
      same = !!o && ((!!myTitle && (o.calendar_id || null) === (me.calendar_id || null) && normalizeTitle(o.title ?? "") === myTitle) || (!!myRid && recurId(o.raw) === myRid));
    } else if (q.refType === "email" && mySender) same = senderOf(r.ref_id) === mySender;
    else same = normalizeTitle(r.prompt) === myPrompt;
    if (same) return r.answer;
  }
  return undefined;
}

/** Answers an open question from an earlier matching answer (no memory, no text). Returns the answered row or undefined. */
export function reuseForOpen(db: Db, userId: string, q: Q & { id: string }) {
  const a = findReusableAnswer(db, userId, { kind: q.kind, refType: q.ref_type, refId: q.ref_id, prompt: q.prompt });
  return a ? applyQuestionAnswer(db, userId, q, q.id, a, undefined, { saveMemory: false }) : undefined;
}
