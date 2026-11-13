import type { Db } from "@/lib/db";
import type { TriageClass } from "./store";
import { contentHash, getTriage, listRules, markAnswered, normalizeTitle, addRule, upsertTriage } from "./store";

/** Question answer -> triage class (skip_all also adds a rule, done by the caller). */
export const ANSWER_CLASS = { required: "essential", optional: "optional", skip: "noise", skip_all: "noise" } as const satisfies Record<string, TriageClass>;
type Ev = { id: string; title: string | null; start: string; end: string; calendar_id: string | null };

export const getEvent = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT id, title, \"start\", \"end\", calendar_id FROM events WHERE id=? AND user_id=?").get(id, userId) as Ev | undefined;

/** Sets an event's class as a user decision (answered=1), creating the triage row when missing. */
export function setEventClass(db: Db, userId: string, e: Ev, cls: TriageClass): void {
  if (!getTriage(db, userId, e.id)) {
    upsertTriage(db, userId, { eventId: e.id, class: cls, contentHash: contentHash({ title: e.title, start: e.start, end: e.end, calendarId: e.calendar_id }) });
  }
  markAnswered(db, userId, e.id, cls);
}

/** One noise rule (calendar + normalized title), and every matching event of the user marked noise. */
export function skipAllLikeEvent(db: Db, userId: string, e: Ev): void {
  db.transaction(() => {
    const title = normalizeTitle(e.title ?? "");
    if (title) {
      const cal = e.calendar_id || null;
      const same = listRules(db, userId).find((r) => (r.calendarId || null) === cal && r.titleNorm === title && !r.sender);
      if (same) {
        if (same.class !== "noise") db.prepare("UPDATE triage_rules SET class='noise', origin='answer' WHERE id=? AND user_id=?").run(same.id, userId);
      } else addRule(db, userId, { calendarId: cal, titleNorm: title, class: "noise", origin: "answer" });
      const all = db.prepare("SELECT id, title, \"start\", \"end\", calendar_id FROM events WHERE user_id=?").all(userId) as Ev[];
      for (const m of all) if ((m.calendar_id || null) === cal && normalizeTitle(m.title ?? "") === title) setEventClass(db, userId, m, "noise");
    }
    setEventClass(db, userId, e, "noise");
  })();
}

/** One noise rule for an email sender (no-op without a sender). */
export function skipAllLikeSender(db: Db, userId: string, emailId: string): void {
  const r = db.prepare("SELECT sender FROM email_items WHERE id=? AND user_id=?").get(emailId, userId) as { sender: string | null } | undefined;
  const sender = r?.sender?.trim();
  if (!sender) return;
  const same = listRules(db, userId).find((x) => x.sender === sender);
  if (same) {
    if (same.class !== "noise") db.prepare("UPDATE triage_rules SET class='noise', origin='answer' WHERE id=? AND user_id=?").run(same.id, userId);
  } else addRule(db, userId, { sender, class: "noise", origin: "answer" });
}

const recurId = (raw: string | null): string | null => {
  try { const v = (JSON.parse(raw ?? "null") as { recurringEventId?: unknown } | null)?.recurringEventId; return typeof v === "string" && v ? v : null; } catch { return null; }
};

/** UTC "HH:MM" of an event start. */
const startHhmm = (iso: string): string => new Date(iso).toISOString().slice(11, 16);

/** Every event of the user in the same recurring series as e (same recurringEventId, or same calendar + normalized title + same HH:MM start), e included. */
export function seriesEvents(db: Db, userId: string, e: Ev): Ev[] {
  const rid = recurId((db.prepare("SELECT raw FROM events WHERE id=? AND user_id=?").get(e.id, userId) as { raw: string | null } | undefined)?.raw ?? null);
  const title = normalizeTitle(e.title ?? "");
  const time = startHhmm(e.start);
  const all = db.prepare("SELECT id, title, \"start\", \"end\", calendar_id, raw FROM events WHERE user_id=?").all(userId) as (Ev & { raw: string | null })[];
  return all.filter((m) => m.id === e.id || (rid && recurId(m.raw) === rid) || (title && (m.calendar_id || null) === (e.calendar_id || null) && normalizeTitle(m.title ?? "") === title && startHhmm(m.start) === time));
}
