import type { Db } from "@/lib/db";
import { loadSettings } from "@/lib/planner/context";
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

export const recurId = (raw: string | null): string | null => {
  try { const v = (JSON.parse(raw ?? "null") as { recurringEventId?: unknown } | null)?.recurringEventId; return typeof v === "string" && v ? v : null; } catch { return null; }
};

/** Every event of the user in the same recurring series as e (same recurringEventId, or same calendar + normalized title + same local HH:MM start), e included. */
export type UserEvent = Ev & { raw: string | null };
/** The user's events, loaded once so a pass can pass them to seriesEvents for every event. */
export const loadUserEvents = (db: Db, userId: string): UserEvent[] =>
  db.prepare("SELECT id, title, \"start\", \"end\", calendar_id, raw FROM events WHERE user_id=?").all(userId) as UserEvent[];

export function seriesEvents(db: Db, userId: string, e: Ev, all: UserEvent[] = loadUserEvents(db, userId)): Ev[] {
  const rid = recurId(all.find((m) => m.id === e.id)?.raw ?? null);
  const title = normalizeTitle(e.title ?? "");
  const tz = loadSettings(db, userId).tz;
  // Local "HH:MM" in tz (DST-stable, unlike UTC); one formatter per call, reused for every event.
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  const time = fmt.format(new Date(e.start));
  return all.filter((m) => m.id === e.id || (rid && recurId(m.raw) === rid) || (title && (m.calendar_id || null) === (e.calendar_id || null) && normalizeTitle(m.title ?? "") === title && fmt.format(new Date(m.start)) === time));
}
