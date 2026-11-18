import type { Db } from "@/lib/db";
import type { Extraction } from "@/lib/agent/extractor";
import { listContextMemories } from "@/lib/memory";
import { getProfile } from "@/lib/memory/profile";
import { listPriorities } from "@/lib/memory/priorities";
import { isClassLike } from "@/lib/triage/class-like";
import { loadUserEvents, seriesEvents, setEventClass, type UserEvent } from "@/lib/triage/actions";
import { upsertNote } from "@/lib/planner/notes";
import { wizardRuleMap } from "@/lib/wizard/rules";
import { contentHash, getTriage, listRules, normalizeTitle, upsertTriage } from "@/lib/triage/store";

export type EventRow = {
  id: string; title: string | null; start: string; end: string; location: string | null;
  calendar_id: string | null; kind: string; source: string; external_id: string; raw: string | null; description: string | null;
};
export type ExtractorContext = {
  events: EventRow[]; emails: Record<string, unknown>[]; assignments: EventRow[];
  profile: Record<string, unknown>; priorities: unknown[]; rules: unknown[]; memories: unknown[];
  periods: unknown[]; ratios: Record<string, number>; goals: unknown[]; todos: unknown[];
};
type Cls = "essential" | "optional" | "noise" | "ask";
type Raw = {
  status?: string; eventType?: string; transparency?: string;
  organizer?: { self?: boolean }; attendees?: { self?: boolean; responseStatus?: string }[];
};

const MAX_EVENTS = 150;
const MAX_EMAILS = 100;
const CONFIDENCE_FLOOR = 0.6;

const parseRaw = (e: EventRow): Raw => {
  const v = e.raw ? safeJson(e.raw) : null;
  return v && typeof v === "object" ? (v as Raw) : {};
};
const myResponse = (r: Raw) => r.attendees?.find((a) => a.self)?.responseStatus ?? null;

/** Stored as "<full>:<material>": full drives re-triage, material (time/title/status) re-opens answered events. */
function hashOf(e: EventRow): string {
  const r = parseRaw(e);
  const base = { title: e.title, start: e.start, end: e.end, status: r.status ?? null };
  const full = contentHash({ ...base, location: e.location, calendarId: e.calendar_id, organizerResponse: myResponse(r) });
  return `${full}:${contentHash(base)}`;
}

const userEvents = (db: Db, userId: string) =>
  db.prepare(`SELECT * FROM events WHERE user_id=? AND kind != 'assignment' AND source != 'wizard' ORDER BY "start", id`).all(userId) as EventRow[];

/** Events new or materially changed since the last triage (D4), capped at maxEvents. */
export function selectForExtraction(db: Db, userId: string, opts: { maxEvents?: number; now?: string } = {}): EventRow[] {
  const nowMs = opts.now ? Date.parse(opts.now) : Date.now();
  const out = userEvents(db, userId).filter((e) => {
    if (!(Date.parse(e.end) > nowMs)) return false;
    const t = getTriage(db, userId, e.id);
    if (!t) return true;
    const [full, material] = hashOf(e).split(":");
    if (!t.content_hash.includes(":")) return t.answered ? false : t.content_hash !== full;
    const [oldFull, oldMaterial] = t.content_hash.split(":");
    return t.answered ? material !== oldMaterial : full !== oldFull;
  });
  return out.slice(0, opts.maxEvents ?? MAX_EVENTS);
}

export function ruleClass(db: Db, userId: string, events: Pick<EventRow, "id" | "title" | "calendar_id">[]): Map<string, Cls> {
  const rules = listRules(db, userId).filter((r) => r.calendarId || r.titleNorm);
  const m = new Map<string, Cls>();
  for (const e of events) {
    const hit = rules.find((r) =>
      (!r.calendarId || r.calendarId === e.calendar_id) && (!r.titleNorm || r.titleNorm === normalizeTitle(e.title ?? "")));
    if (hit) m.set(e.id, hit.class);
  }
  return m;
}
const writeRule = (db: Db, userId: string, e: EventRow, cls: Cls) =>
  upsertTriage(db, userId, { eventId: e.id, class: cls, reason: "matches a triage rule", confidence: 1, contentHash: hashOf(e) });

/** True when the user answered this event and it has not materially changed since (a legacy hash without ":" counts as unchanged). */
function answerStands(db: Db, userId: string, e: EventRow): boolean {
  const t = getTriage(db, userId, e.id);
  return !!t?.answered && (!t.content_hash.includes(":") || t.content_hash.split(":")[1] === hashOf(e).split(":")[1]);
}
const writePick = (db: Db, userId: string, e: EventRow, essential: boolean) => {
  if (answerStands(db, userId, e)) return;
  upsertTriage(db, userId, { eventId: e.id, class: essential ? "essential" : "optional", reason: "your pick in setup", confidence: 1, contentHash: hashOf(e) });
};

/** Applies triage rules first: writes event_triage for matches, returns the rest for the LLM. */
export function applyRules(db: Db, userId: string, events: EventRow[]): { matched: EventRow[]; remaining: EventRow[] } {
  const hits = ruleClass(db, userId, events);
  const matched = events.filter((e) => hits.has(e.id));
  for (const e of matched) writeRule(db, userId, e, hits.get(e.id)!);
  return { matched, remaining: events.filter((e) => !hits.has(e.id)) };
}

/** A decided (answered) member of e's series passes its class on to e; true when that happened. An event with its own answer keeps it. */
function inheritSeries(db: Db, userId: string, e: EventRow, all: UserEvent[]): boolean {
  if (getTriage(db, userId, e.id)?.answered) return false;
  for (const m of seriesEvents(db, userId, e, all)) {
    const row = m.id !== e.id ? getTriage(db, userId, m.id) : undefined;
    if (row?.answered) { setEventClass(db, userId, e, row.class); return true; }
  }
  return false;
}

/** Writes event_triage (and passive notes) from extractor output (D5). */
export function applyExtraction(db: Db, userId: string, output: Extraction, events: EventRow[], now: Date = new Date()): void {
  const byId = new Map(events.map((e) => [e.id, e]));
  let all: UserEvent[] | undefined;
  const picks = wizardRuleMap(db, userId, events);
  for (const o of output.events) {
    const e = byId.get(o.event_id);
    if (!e) continue;
    if (picks.has(e.id)) { writePick(db, userId, e, picks.get(e.id)!); continue; } // the user's own pick beats the model
    const doubtful = o.class === "ask" || (o.class === "essential" && (o.confidence < CONFIDENCE_FLOOR || e.source === "email"));
    // Only a doubtful (assumed) event takes its series' answer; a confident one stands.
    if (doubtful && inheritSeries(db, userId, e, (all ??= loadUserEvents(db, userId)))) continue;
    upsertTriage(db, userId, { eventId: e.id, class: o.class === "ask" ? "essential" : o.class, reason: o.reason, confidence: o.confidence, contentHash: hashOf(e) });
    if (doubtful) upsertNote(db, userId, `event:${e.id}`, `Assumed fixed: ${o.reason || "unclear whether this is fixed"}`);
  }
  // Model-returned questions are discarded: doubtful cases are decided by rule and leave a note.
}

const WORK = /\b(lectures?|class|lab|seminar|exam|midterm|final|quiz|test)\b/i;
function jobOrg(profile: Record<string, unknown>): string | null {
  const job = typeof profile.job === "string" ? profile.job.trim() : "";
  if (!job) return null;
  return normalizeTitle(/\bat\s+(.+)$/i.exec(job)?.[1] ?? job);
}

/** Rule-based classification when the extractor failed (D6). */
export function fallbackClassify(db: Db, userId: string, events: EventRow[], now: Date = new Date()): void {
  const hits = ruleClass(db, userId, events);
  const picks = wizardRuleMap(db, userId, events);
  const org = jobOrg(getProfile(db, userId));
  const seen = new Set<string>();
  let all: UserEvent[] | undefined;
  const writes: (() => void)[] = [];
  const sorted = [...events].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const e of sorted) {
    const title = normalizeTitle(e.title ?? "");
    const key = `${title}|${e.start}|${e.end}`;
    if (picks.has(e.id)) { writes.push(() => writePick(db, userId, e, picks.get(e.id)!)); seen.add(key); continue; }
    if (answerStands(db, userId, e)) { seen.add(key); continue; } // an answer is never overwritten by a guess
    if (hits.has(e.id)) { writes.push(() => writeRule(db, userId, e, hits.get(e.id)!)); continue; }
    const r = parseRaw(e);
    const dup = seen.has(key);
    seen.add(key);
    const theirs = r.organizer?.self === false;
    let c: Cls = "essential", reason = "unclear whether this matters", conf = 0.3, assumed = true;
    let hard = false;
    const pick = (cc: Cls, rr: string, ff: number) => { [c, reason, conf, assumed] = [cc, rr, ff, false]; hard = ff >= 0.8; };
    if (r.status === "cancelled") pick("noise", "cancelled", 0.8);
    else if (myResponse(r) === "declined") pick("noise", "you declined", 0.8);
    else if (dup) pick("noise", "duplicate of an event on another calendar", 0.8);
    else if (isClassLike(e)) pick("essential", "class, lecture or lab", 0.7);
    else if (theirs && (r.eventType === "outOfOffice" || r.transparency === "transparent")) pick("noise", "someone else's out-of-office or hold", 0.8);
    else if (org && new RegExp(`\\b${org.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(title)) pick("essential", "matches your job (profile) shift", 0.7);
    else if (["class", "work", "exam", "assignment", "deadline"].includes(e.kind) || WORK.test(e.title ?? "")) pick("essential", "class, work or exam", 0.7);
    else if (r.organizer?.self === true || myResponse(r) === "accepted") pick("essential", "you organise or accepted it", 0.7);
    // Hard facts (cancelled, declined, duplicate, someone else's hold) beat inheritance; keyword and organiser picks are guesses and yield to it.
    if (!hard && inheritSeries(db, userId, e, (all ??= loadUserEvents(db, userId)))) continue;
    writes.push(() => {
      upsertTriage(db, userId, { eventId: e.id, class: c, reason, confidence: conf, contentHash: hashOf(e) });
      if (assumed) upsertNote(db, userId, `event:${e.id}`, `Assumed fixed: ${reason}`);
    });
  }
  // Rule-hit and fallback writes are queued and run after the loop, so inheritance reads never see them mid-run. Inherited rows are written immediately by inheritSeries.
  for (const w of writes) w();
}

/** Median actual/estimate per task kind from task_log (D8): needs 3 samples, clamped 0.5-2. */
export function estimateRatios(db: Db, userId: string): Record<string, number> {
  const rows = db.prepare("SELECT kind, estimate_min e, actual_min a FROM task_log WHERE user_id=? AND estimate_min>0 AND actual_min>0")
    .all(userId) as { kind: string; e: number; a: number }[];
  const by: Record<string, number[]> = {};
  for (const r of rows) (by[r.kind] ??= []).push(r.a / r.e);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(by)) {
    if (v.length < 3) continue;
    v.sort((x, y) => x - y);
    const mid = v.length >> 1;
    const med = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
    out[k] = Math.min(2, Math.max(0.5, med));
  }
  return out;
}

export function buildExtractorContext(db: Db, userId: string, now: string): ExtractorContext {
  const emails = (db.prepare(
    "SELECT id, sender, subject, snippet, received_at, extracted, link_url FROM email_items WHERE user_id=? AND judged_at IS NULL ORDER BY received_at ASC, id LIMIT ?",
  ).all(userId, MAX_EMAILS) as (Record<string, unknown> & { extracted: string | null })[])
    .map((m) => ({ ...m, extracted: m.extracted ? safeJson(m.extracted) : null }));
  const assignments = db.prepare(
    `SELECT * FROM events e WHERE user_id=? AND kind='assignment' AND "end" >= ?
       AND NOT EXISTS (SELECT 1 FROM todos t WHERE t.user_id=e.user_id AND t.source='canvas' AND t.source_ref=e.id)
     ORDER BY "start", id LIMIT ?`,
  ).all(userId, now.slice(0, 10), MAX_EVENTS) as EventRow[];
  return {
    events: selectForExtraction(db, userId, { now }), emails,
    goals: db.prepare("SELECT id, title, kind AS type, deadline, frequency, preferred_times FROM goals WHERE user_id=? AND active=1 ORDER BY created_at, id").all(userId),
    todos: db.prepare("SELECT id, title, due_at, estimate_min FROM todos WHERE user_id=? AND done_at IS NULL ORDER BY due_at IS NULL, due_at, id").all(userId), assignments,
    profile: getProfile(db, userId), priorities: listPriorities(db, userId), rules: listRules(db, userId),
    memories: listContextMemories(db, userId),
    periods: db.prepare(`SELECT id, kind, title, "start", "end" FROM academic_periods WHERE user_id=? ORDER BY "start"`).all(userId),
    ratios: estimateRatios(db, userId),
  };
}
const safeJson = (s: string): unknown => {
  try { return JSON.parse(s); } catch { return null; }
};
