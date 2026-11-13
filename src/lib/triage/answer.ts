import type { Db } from "@/lib/db";
import { createMemory } from "@/lib/memory";
import { ANSWER_CLASS, getEvent, seriesEvents, setEventClass, skipAllLikeEvent, skipAllLikeSender } from "./actions";
import { answerQuestion } from "./questions";

/** The one answer path: records the answer, applies event/email effects and saves trimmed text as a preference, atomically. Undefined when already answered. */
export function applyQuestionAnswer(
  db: Db,
  userId: string,
  q: { ref_type: string; ref_id: string },
  id: string,
  answer: keyof typeof ANSWER_CLASS,
  text?: string,
  opts: { saveMemory?: boolean } = {},
) {
  const t = text?.trim() || undefined;
  return db.transaction(() => {
    const done = answerQuestion(db, userId, id, answer, t);
    if (!done) return undefined;
    if (q.ref_type === "event") {
      const e = getEvent(db, userId, q.ref_id);
      if (e) {
        if (answer === "skip_all") skipAllLikeEvent(db, userId, e);
        else {
          setEventClass(db, userId, e, ANSWER_CLASS[answer]);
          const now = Date.now();
          for (const m of seriesEvents(db, userId, e)) if (m.id !== e.id && Date.parse(m.start) >= now) setEventClass(db, userId, m, ANSWER_CLASS[answer]);
        }
      }
    } else if (q.ref_type === "email" && answer === "skip_all") skipAllLikeSender(db, userId, q.ref_id);
    if (t && opts.saveMemory !== false) createMemory(db, userId, { kind: "preference", content: t });
    return done;
  })();
}
