import type { Extraction } from "@/lib/agent/extractor";
import type { Db } from "@/lib/db";
import type { EventRow } from "@/lib/triage";

export const NOW = "2026-02-02T09:00:00.000Z"; // a Monday
export function addUser(db: Db, id: string): void {
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(id, `sub-${id}`, `${id}@x.test`, id, null, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
}
export function addAccount(db: Db, userId: string, email = `${userId}@gmail.test`): string {
  const id = `acc-${userId}`;
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(id, userId, "google", id, email);
  for (const c of ["cal-main", "cal-work"]) {
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES(?,?,?,?,?)").run(`${c}-${userId}`, userId, id, c, c);
  }
  return id;
}
export type EvSpec = {
  key: string; title: string; start: string; end?: string; cal?: string; kind?: string; source?: string;
  location?: string; raw?: Record<string, unknown>;
};
/** event id = `ev-<key>`; raw uses Google-style fields: status, organizer.self, attendees[].self/responseStatus, transparency, eventType. */
export function addEvent(db: Db, userId: string, s: EvSpec): string {
  const id = `ev-${s.key}`;
  const end = s.end ?? s.start.replace(/T(\d\d)/, (_m, h: string) => `T${String(Number(h) + 1).padStart(2, "0")}`);
  db.prepare(
    `INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",location,raw,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, userId, s.source ?? "google", id, `${s.cal ?? "cal-main"}-${userId}`, s.title, s.start, end, s.location ?? null, JSON.stringify(s.raw ?? {}), s.kind ?? "event");
  return id;
}
export const loadEvents = (db: Db, userId: string): EventRow[] =>
  db.prepare("SELECT * FROM events WHERE user_id=? ORDER BY id").all(userId) as EventRow[];

const accepted = { status: "confirmed", attendees: [{ self: true, responseStatus: "accepted" }] };
const other = { status: "confirmed", organizer: { self: false, email: "someone@else.test" }, attendees: [{ self: true, responseStatus: "needsAction" }] };
const mine = { status: "confirmed", organizer: { self: true } };

/** The mixed-week fixture. Profile job "barista at Bean Co" is set by the tests that need it. */
export const WEEK: EvSpec[] = [
  { key: "class", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", raw: { ...other, eventType: "default" }, location: "Hall A" },
  { key: "shift", title: "Bean Co shift", start: "2026-02-03T13:00:00Z", end: "2026-02-03T19:00:00Z", raw: other },
  { key: "exam", title: "Chem midterm exam", start: "2026-02-04T15:00:00Z", raw: other },
  { key: "meeting", title: "Project sync", start: "2026-02-04T17:00:00Z", raw: accepted },
  { key: "club", title: "Robotics club social", start: "2026-02-05T22:00:00Z", raw: other },
  { key: "webinar", title: "Webinar: Careers in AI", start: "2026-02-05T18:00:00Z", raw: other },
  { key: "declined", title: "Faculty mixer", start: "2026-02-03T20:00:00Z", raw: { status: "confirmed", attendees: [{ self: true, responseStatus: "declined" }] } },
  { key: "dup", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", cal: "cal-work", raw: { ...other, eventType: "default" }, location: "Hall A" },
  { key: "ooo", title: "Sam OOO", start: "2026-02-06T00:00:00Z", end: "2026-02-07T00:00:00Z", raw: { status: "confirmed", eventType: "outOfOffice", organizer: { self: false }, transparency: "transparent" } },
  { key: "newsletter", title: "Newsletter launch party (invite)", start: "2026-02-06T19:00:00Z", raw: other },
  { key: "office", title: "Office hours", start: "2026-02-05T15:00:00Z", raw: other },
  { key: "mine", title: "Study group", start: "2026-02-04T20:00:00Z", raw: mine },
];
export function seedWeek(db: Db, userId: string): Record<string, string> {
  addAccount(db, userId);
  return Object.fromEntries(WEEK.map((s) => [s.key, addEvent(db, userId, s)]));
}
/** What a good extractor says about the week. */
export const EXTRACTION: Extraction = {
  events: [
    { event_id: "ev-class", class: "essential", reason: "class", confidence: 0.95 },
    { event_id: "ev-shift", class: "essential", reason: "job shift", confidence: 0.9 },
    { event_id: "ev-exam", class: "essential", reason: "exam", confidence: 0.98 },
    { event_id: "ev-meeting", class: "essential", reason: "accepted meeting", confidence: 0.85 },
    { event_id: "ev-club", class: "optional", reason: "club social", confidence: 0.7 },
    { event_id: "ev-webinar", class: "optional", reason: "webinar", confidence: 0.6 },
    { event_id: "ev-declined", class: "noise", reason: "declined", confidence: 0.95 },
    { event_id: "ev-dup", class: "noise", reason: "duplicate of ev-class", confidence: 0.9 },
    { event_id: "ev-ooo", class: "noise", reason: "colleague out of office", confidence: 0.9 },
    { event_id: "ev-newsletter", class: "noise", reason: "newsletter invite", confidence: 0.8 },
    { event_id: "ev-office", class: "ask", reason: "unclear whether you need it", confidence: 0.4 },
    { event_id: "ev-mine", class: "optional", reason: "own study group", confidence: 0.7 },
  ],
  tasks: [], questions: [], profile_suggestions: [],
};

// ---- emails ----
export type EmailSpec = {
  key: string; sender: string; subject: string; snippet?: string; link?: string | null; received?: string;
  extracted?: { kind: "deadline" | "event"; title: string; date: string; confidence: number }[] | null;
};
export function addEmail(db: Db, userId: string, accountId: string, e: EmailSpec): string {
  const id = `em-${e.key}`;
  db.prepare("INSERT INTO email_items(id,user_id,linked_account_id,message_id,sender,subject,received_at,snippet,extracted,link_url) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(id, userId, accountId, id, e.sender, e.subject, e.received ?? "2026-02-01T12:00:00Z", e.snippet ?? "",
      e.extracted ? JSON.stringify(e.extracted) : null, e.link === undefined ? `https://mail.google.com/mail/u/0/#inbox/${id}` : e.link);
  return id;
}
export const EMAILS: EmailSpec[] = [
  { key: "reply", sender: "advisor@uni.test", subject: "Can you reply with your course choices?", snippet: "Please reply by Friday." },
  { key: "form", sender: "registrar@uni.test", subject: "Submit housing form", snippet: "Form due Feb 10.", extracted: [{ kind: "deadline", title: "Submit housing form", date: "2026-02-10T17:00:00Z", confidence: 0.8 }] },
  { key: "fee", sender: "billing@uni.test", subject: "Pay lab fee", snippet: "Fee due Feb 12.", extracted: [{ kind: "deadline", title: "Pay lab fee", date: "2026-02-12T17:00:00Z", confidence: 0.8 }] },
  { key: "prof", sender: "prof.lee@uni.test", subject: "Reading response 3", snippet: "Due Feb 9.", extracted: [{ kind: "deadline", title: "Reading response 3", date: "2026-02-09T23:59:00Z", confidence: 0.9 }] },
  { key: "schol", sender: "awards@foundation.test", subject: "Scholarship: upload transcript", snippet: "Upload by Feb 14.", extracted: [{ kind: "deadline", title: "Upload scholarship transcript", date: "2026-02-14T23:59:00Z", confidence: 0.8 }] },
  { key: "appt", sender: "clinic@health.test", subject: "Appointment Feb 11", snippet: "Dentist appointment Feb 11 10:00.", extracted: [{ kind: "event", title: "Dentist appointment", date: "2026-02-11T15:00:00Z", confidence: 0.8 }] },
  { key: "promo", sender: "noreply@shop.test", subject: "50% off everything - unsubscribe anytime", snippet: "Sale ends Feb 8", extracted: [{ kind: "deadline", title: "Sale ends", date: "2026-02-08T23:59:00Z", confidence: 0.5 }] },
  { key: "news", sender: "newsletter@digest.test", subject: "Your weekly digest", snippet: "Read online. Unsubscribe.", extracted: null },
  { key: "canvasdup", sender: "ta.jordan@uni.test", subject: "Reminder: ENGL 201 Essay 2", snippet: "Due Feb 6.", extracted: [{ kind: "deadline", title: "ENGL 201 Essay 2 due Friday", date: "2026-02-06T23:59:00Z", confidence: 0.7 }] },
];
type Task = Extraction["tasks"][number];
export const emailTask = (ref: string, title: string, due: string | null, priority: number, extra: Partial<Task> = {}): Task =>
  ({ source: "email", ref, title, due_at: due, estimate_min: 30, priority, area: null, explainer: null, link: null, ...extra });
export const EMAIL_TASKS: Task[] = [
  emailTask("em-reply", "Reply to advisor about course choices", "2026-02-06T17:00:00Z", 2, { explainer: "Your advisor needs your picks to hold seats." }),
  emailTask("em-form", "Submit housing form", "2026-02-10T17:00:00Z", 1, { explainer: "should be dropped: priority < 2" }),
  emailTask("em-fee", "Pay lab fee", "2026-02-12T17:00:00Z", 2, { explainer: "Late fees apply after the 12th." }),
  emailTask("em-prof", "Reading response 3", "2026-02-09T23:59:00Z", 3, { area: "school", explainer: "Counts toward participation." }),
  emailTask("em-schol", "Upload scholarship transcript", "2026-02-14T23:59:00Z", 2, { area: "scholarships", explainer: "Required step of the application." }),
  emailTask("em-appt", "Book dentist follow-up", null, 0),
  emailTask("em-promo", "Use 50% off coupon", "2026-02-08T23:59:00Z", 1),
];
/** Task for the email about a Canvas assignment; sender is a human TA (not automated noise). */
export const CANVAS_DUP_TASK: Task = emailTask("em-canvasdup", "ENGL 201 Essay 2", "2026-02-06T23:59:00Z", 2);

/** A user who finished the setup wizard: the planner plans everything (no wizard_progress row = only essentials), with one all-day task block. */
export function seedWizardDone(db: Db, userId: string): void {
  db.prepare("INSERT OR REPLACE INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(userId);
  seedTaskBlocks(db, userId);
}

/** Task blocks from the wizard's tasks step: one all-day block per kind on every day (task work only lands in them). A to-do with no kind uses the only kind. */
export function seedTaskBlocks(db: Db, userId: string, kinds: string[] = ["school"]): void {
  const ins = db.prepare("INSERT OR REPLACE INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)");
  for (const kind of kinds) ins.run(`tb-${userId}-${kind}`, userId, kind, kind, "[0,1,2,3,4,5,6]", 0, 1440, 90, "[]");
}
