import { createHash } from "node:crypto";
import type { Db } from "@/lib/db";
import { listContextMemories } from "@/lib/memory";
import { parseBoundaries, type Boundaries } from "./boundaries";
import { emailLink, eventLink } from "./links";
import type { Period } from "./slots";

export type GoalRow = {
  id: string; kind: string; title: string; duration_min: number | null; frequency: string | null;
  preferred_times: string | null; deadline: string | null; priority: number; notes: string | null;
};
export type SessionRow = {
  id: string; goal_id: string | null; title: string; start: string; end: string; status: string; locked: number; source: string; updated_at: string;
};
export type EventRow = { id: string; title: string | null; start: string; end: string; all_day: number; raw: string | null };
export type EmailRow = { id: string; subject: string | null; sender: string | null; received_at: string | null; message_id: string; account_email: string | null };

export type PlannerContext = {
  tz: string;
  boundaries: Boundaries;
  from: string;
  to: string;
  goals: GoalRow[];
  sessions: SessionRow[];
  events: EventRow[];
  emails: EmailRow[];
  periods: Period[];
  /** Numeric refs (1..n per kind) to ids; todo links per event/email ref. */
  goalRefs: Map<number, string>;
  sessionRefs: Map<number, string>;
  eventLinks: Map<string, string | null>;
  emailLinks: Map<string, string | null>;
  agentJson: unknown;
};

const DAY = 86400000;
const hasTable = (db: Db, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

export function loadSettings(db: Db, userId: string): Boundaries {
  const row = db.prepare("SELECT timezone, prefs FROM user_settings WHERE user_id = ?").get(userId) as
    | { timezone: string; prefs: string }
    | undefined;
  let prefs: Record<string, unknown> = {};
  try {
    const p = JSON.parse(row?.prefs ?? "{}") as unknown;
    if (typeof p === "object" && p !== null && !Array.isArray(p)) prefs = p as Record<string, unknown>;
  } catch {
    /* defaults */
  }
  return parseBoundaries({ ...prefs, timezone: row?.timezone });
}

export function loadPeriods(db: Db, userId: string): Period[] {
  if (!hasTable(db, "academic_periods")) return [];
  return db
    .prepare(`SELECT kind, "start", "end" FROM academic_periods WHERE user_id = ? ORDER BY "start"`)
    .all(userId) as Period[];
}

/** Hash of ids + updated_at of everything the planner reads, plus the settings and memories it uses. */
export function changeHash(db: Db, userId: string): string {
  const h = createHash("sha256");
  const tables: [string, string][] = [
    ["events", "id, updated_at"],
    ["email_items", "id, updated_at"],
    ["goals", "id, updated_at"],
    ["todos", "id, updated_at"],
    ["planned_sessions", "id, updated_at"],
  ];
  if (hasTable(db, "academic_periods")) tables.push(["academic_periods", `id, "start", "end"`]);
  for (const [t, cols] of tables) {
    h.update(t);
    h.update(JSON.stringify(db.prepare(`SELECT ${cols} FROM ${t} WHERE user_id = ? ORDER BY id`).all(userId)));
  }
  h.update("settings");
  h.update(JSON.stringify(loadSettings(db, userId)));
  h.update("memories");
  h.update(JSON.stringify(listContextMemories(db, userId).map((m) => ({ kind: m.kind, content: m.content }))));
  return h.digest("hex");
}

/**
 * Active goals plus planned sessions and events. `window` reads every row overlapping [now, toMs) with no
 * cap (for slot checks after the agent run); otherwise a capped read for the agent prompt, including the last 14 days.
 */
export function loadLive(
  db: Db, userId: string, now: Date, toMs: number, window = false,
): { sessions: SessionRow[]; events: EventRow[]; goals: GoalRow[] } {
  const goals = db
    .prepare(
      `SELECT id, kind, title, duration_min, frequency, preferred_times, deadline, priority, notes FROM goals
       WHERE user_id = ? AND active = 1 ORDER BY created_at, id`,
    )
    .all(userId) as GoalRow[];
  const to = new Date(toMs).toISOString();
  const sessions = (window
    ? db
        .prepare(
          `SELECT id, goal_id, title, "start", "end", status, locked, source, updated_at FROM planned_sessions
           WHERE user_id = ? AND "start" < ? AND "end" > ? ORDER BY "start", id`,
        )
        .all(userId, to, now.toISOString())
    : db
        .prepare(
          `SELECT id, goal_id, title, "start", "end", status, locked, source, updated_at FROM planned_sessions
           WHERE user_id = ? AND "start" >= ? ORDER BY "start", id LIMIT 400`,
        )
        .all(userId, new Date(now.getTime() - 14 * DAY).toISOString())) as SessionRow[];
  const events = (window
    ? db
        .prepare(
          `SELECT id, title, "start", "end", all_day, raw FROM events
           WHERE user_id = ? AND "start" < ? AND "end" > ? ORDER BY "start", id`,
        )
        .all(userId, to, now.toISOString())
    : db
        .prepare(
          `SELECT id, title, "start", "end", all_day, raw FROM events
           WHERE user_id = ? AND "end" >= ? AND "start" <= ? ORDER BY "start", id LIMIT 300`,
        )
        .all(userId, now.toISOString(), to)) as EventRow[];
  return { sessions, events, goals };
}

export function loadContext(db: Db, userId: string, now: Date, boundaries: Boundaries, toMs: number): PlannerContext {
  const from = now.toISOString();
  const to = new Date(toMs).toISOString();
  const { sessions, events, goals } = loadLive(db, userId, now, toMs);
  const emails = db
    .prepare(
      `SELECT e.id, e.subject, e.sender, e.received_at, e.message_id, a.account_email FROM email_items e
       LEFT JOIN linked_accounts a ON a.id = e.linked_account_id AND a.user_id = e.user_id
       WHERE e.user_id = ? AND e.received_at >= ? ORDER BY e.received_at, e.id LIMIT 100`,
    )
    .all(userId, new Date(now.getTime() - 14 * DAY).toISOString()) as EmailRow[];
  const periods = loadPeriods(db, userId);
  const todos = db
    .prepare(`SELECT title, priority, due FROM todos WHERE user_id = ? AND done_at IS NULL ORDER BY created_at LIMIT 100`)
    .all(userId);
  const memories = listContextMemories(db, userId).map((m) => ({ kind: m.kind, content: m.content }));

  const goalRefs = new Map(goals.map((g, i) => [i + 1, g.id] as const));
  const goalRefOf = new Map(goals.map((g, i) => [g.id, i + 1] as const));
  const sessionRefs = new Map(sessions.map((s, i) => [i + 1, s.id] as const));
  const eventLinks = new Map(events.map((e, i) => [String(i + 1), eventLink(e.raw)] as const));
  const emailLinks = new Map(emails.map((e, i) => [String(i + 1), emailLink(e.account_email, e.message_id)] as const));

  const agentJson = {
    now: from,
    timezone: boundaries.tz,
    window: { from, to },
    boundaries: { sleepStart: boundaries.sleepStart, sleepEnd: boundaries.sleepEnd, noWork: boundaries.noWork, bufferMin: boundaries.bufferMin },
    goals: goals.map((g, i) => ({
      ref: i + 1, kind: g.kind, title: g.title, duration_min: g.duration_min, frequency: g.frequency,
      preferred_times: g.preferred_times, deadline: g.deadline, priority: g.priority,
    })),
    sessions: sessions.map((s, i) => ({
      ref: i + 1, goal_ref: s.goal_id ? goalRefOf.get(s.goal_id) ?? null : null,
      title: s.title, start: s.start, end: s.end, status: s.status, locked: !!s.locked, source: s.source,
    })),
    events: events.map((e, i) => ({ ref: i + 1, title: e.title, start: e.start, end: e.end, all_day: !!e.all_day })),
    emails: emails.map((e, i) => ({ ref: i + 1, subject: e.subject, sender: e.sender, received_at: e.received_at })),
    periods,
    todos,
    memories,
  };
  return { tz: boundaries.tz, boundaries, from, to, goals, sessions, events, emails, periods, goalRefs, sessionRefs, eventLinks, emailLinks, agentJson };
}
