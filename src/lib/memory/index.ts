import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type MemoryKind = "preference" | "boundary" | "decision";
export type MemoryInput = { kind: MemoryKind; content: string };
export type Memory = {
  id: string;
  user_id: string;
  kind: MemoryKind;
  content: string;
  pinned: number;
  source: string;
  status: string;
};
export type Fail = { ok: false; error: string };
export type Result = { ok: true } | Fail;
export type MemoryResult = { ok: true; memory: Memory } | Fail;
export type DecisionAction = "accept" | "reject" | "move";

const MAX_CONTENT = 500;
const MAX_PROPOSALS = 5;
const KINDS = ["preference", "boundary", "decision"];
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const NOT_FOUND: Fail = { ok: false, error: "not-found" };
const INVALID: Fail = { ok: false, error: "invalid-content" };
const validContent = (c: unknown): c is string =>
  typeof c === "string" && c.length > 0 && c.length <= MAX_CONTENT;
const validInput = (i: MemoryInput): boolean => validContent(i.content) && KINDS.includes(i.kind);

const getOne = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT * FROM memories WHERE id = ? AND user_id = ?").get(id, userId) as Memory | undefined;

const insert = (db: Db, userId: string, i: MemoryInput, source: string, status: string): string => {
  const id = randomUUID();
  db.prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES(?,?,?,?,?,?)").run(
    id, userId, i.kind, i.content, source, status,
  );
  return id;
};

export function createMemory(db: Db, userId: string, input: MemoryInput): MemoryResult {
  if (!validInput(input)) return INVALID;
  const id = insert(db, userId, input, "user", "active");
  return { ok: true, memory: getOne(db, userId, id)! };
}

export function listMemories(db: Db, userId: string): Memory[] {
  return db.prepare("SELECT * FROM memories WHERE user_id = ? ORDER BY rowid").all(userId) as Memory[];
}

export function listContextMemories(db: Db, userId: string): Memory[] {
  return db
    .prepare("SELECT * FROM memories WHERE user_id = ? AND status = 'active' ORDER BY pinned DESC, rowid")
    .all(userId) as Memory[];
}

export function updateMemory(
  db: Db,
  userId: string,
  id: string,
  patch: { content?: string; kind?: MemoryKind },
): Result {
  const cur = getOne(db, userId, id);
  if (!cur) return NOT_FOUND;
  const next = { content: patch.content ?? cur.content, kind: patch.kind ?? cur.kind };
  if (!validInput(next)) return INVALID;
  db.prepare(`UPDATE memories SET content = ?, kind = ?, updated_at = ${NOW} WHERE id = ? AND user_id = ?`).run(
    next.content, next.kind, id, userId,
  );
  return { ok: true };
}

export function pinMemory(db: Db, userId: string, id: string, pinned: boolean): Result {
  const r = db
    .prepare(`UPDATE memories SET pinned = ?, updated_at = ${NOW} WHERE id = ? AND user_id = ?`)
    .run(pinned ? 1 : 0, id, userId);
  return r.changes ? { ok: true } : NOT_FOUND;
}

export function deleteMemory(db: Db, userId: string, id: string): Result {
  const r = db.prepare("DELETE FROM memories WHERE id = ? AND user_id = ?").run(id, userId);
  return r.changes ? { ok: true } : NOT_FOUND;
}

export function proposeMemories(db: Db, userId: string, items: MemoryInput[]): Result {
  db.transaction(() => {
    for (const i of items.slice(0, MAX_PROPOSALS)) {
      if (validInput(i)) insert(db, userId, i, "agent", "proposed");
    }
  })();
  return { ok: true };
}

const setStatus = (db: Db, userId: string, id: string, status: string): Result => {
  const r = db
    .prepare(
      `UPDATE memories SET status = ?, updated_at = ${NOW} WHERE id = ? AND user_id = ? AND status = 'proposed'`,
    )
    .run(status, id, userId);
  return r.changes ? { ok: true } : NOT_FOUND;
};
export const acceptProposal = (db: Db, userId: string, id: string): Result => setStatus(db, userId, id, "active");
export const rejectProposal = (db: Db, userId: string, id: string): Result => setStatus(db, userId, id, "rejected");

const ISO_Z = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/;
const toIso = (s: unknown): string | null => {
  if (typeof s !== "string" || !ISO_Z.test(s)) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  // round-trip: reject impossible dates such as Feb 30 that Date would roll over
  return d.toISOString().slice(0, 10) === s.slice(0, 10) ? d.toISOString() : null;
};

export const DEFAULT_TZ = "America/New_York";

/** The user's IANA timezone from user_settings; default when unset or invalid. */
export function userTimezone(db: Db, userId: string): string {
  const r = db.prepare("SELECT timezone FROM user_settings WHERE user_id = ?").get(userId) as
    | { timezone: string | null }
    | undefined;
  const tz = r?.timezone;
  if (!tz) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

/** "Mon, Mar 2, 9:00 AM" in tz; never throws (a malformed iso is returned as given). */
export function formatWhen(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function recordSessionDecision(
  db: Db,
  userId: string,
  sessionId: string,
  action: DecisionAction,
  times?: { start: string; end: string },
): Result {
  const s = db
    .prepare('SELECT title, "start", "end", status, locked FROM planned_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as { title: string; start: string; end: string; status: string; locked: number } | undefined;
  if (!s) return NOT_FOUND;
  if (s.status !== "planned" && s.status !== "moved") return { ok: false, error: "invalid-state" };
  const upd = (set: string, ...args: string[]) =>
    db
      .prepare(`UPDATE planned_sessions SET ${set}, updated_at = ${NOW} WHERE id = ? AND user_id = ?`)
      .run(...args, sessionId, userId);
  let start = "";
  let end = "";
  if (action === "move") {
    const a = toIso(times?.start);
    const b = toIso(times?.end);
    if (!a || !b || Date.parse(b) <= Date.parse(a)) return { ok: false, error: "invalid-times" };
    start = a;
    end = b;
  }
  // repeating a decision that is already in effect changes nothing and adds no memory
  if (action === "accept" && s.locked === 1) return { ok: true };
  if (action === "move" && s.status === "moved" && s.start === start && s.end === end) return { ok: true };
  const tz = userTimezone(db, userId);
  const at = (iso: string) => `${formatWhen(iso, tz)} ${tz}`;
  db.transaction(() => {
    let content: string;
    if (action === "accept") {
      upd("locked = 1");
      content = `Accepted "${s.title}" at ${at(s.start)}.`;
    } else if (action === "reject") {
      upd("status = 'skipped'");
      content = `Rejected "${s.title}" planned for ${at(s.start)}.`;
    } else {
      upd(`"start" = ?, "end" = ?, status = 'moved', locked = 1`, start, end);
      content = `Moved "${s.title}" from ${at(s.start)} to ${at(start)}.`;
    }
    insert(db, userId, { kind: "decision", content: content.slice(0, MAX_CONTENT) }, "user", "active");
  })();
  return { ok: true };
}
