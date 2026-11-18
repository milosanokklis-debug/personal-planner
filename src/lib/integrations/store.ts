import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type UpsertResult = "inserted" | "updated" | "unchanged";

export type SyncedEvent = {
  source: string;
  externalId: string;
  kind: "event" | "assignment" | "academic";
  title: string | null;
  start: string;
  end: string;
  allDay?: boolean;
  location?: string | null;
  description?: string | null;
  calendarId?: string | null;
  raw?: string | null;
};

export type EmailItemInput = {
  linkedAccountId: string;
  messageId: string;
  threadId?: string | null;
  sender?: string | null;
  subject?: string | null;
  receivedAt?: string | null;
  snippet?: string | null;
  extracted?: string | null;
  linkUrl?: string | null;
};

export type AcademicPeriodInput = {
  source: string;
  externalId: string;
  kind: "term" | "break" | "holiday" | "finals";
  title: string;
  start: string;
  end: string;
  linkedAccountId?: string | null;
};

const now = () => new Date().toISOString();
const q = (c: string) => `"${c}"`;

/** Insert or update one row by key; updated_at only moves when a content column changed. */
function upsertRow(
  db: Db,
  table: string,
  keys: Record<string, unknown>,
  content: Record<string, unknown>,
): UpsertResult {
  const kc = Object.keys(keys);
  const cc = Object.keys(content);
  const where = kc.map((c) => `${q(c)} = ?`).join(" AND ");
  const existing = db
    .prepare(`SELECT ${cc.map(q).join(",")} FROM ${table} WHERE ${where}`)
    .get(...Object.values(keys)) as Record<string, unknown> | undefined;
  const t = now();
  if (!existing) {
    const all = { ...keys, ...content };
    const names = Object.keys(all);
    db.prepare(
      `INSERT INTO ${table}(id,${names.map(q).join(",")},created_at,updated_at) VALUES(?,${names.map(() => "?").join(",")},?,?)`,
    ).run(randomUUID(), ...Object.values(all), t, t);
    return "inserted";
  }
  if (cc.every((c) => existing[c] === content[c])) return "unchanged";
  db.prepare(`UPDATE ${table} SET ${cc.map((c) => `${q(c)} = ?`).join(",")}, updated_at = ? WHERE ${where}`)
    .run(...Object.values(content), t, ...Object.values(keys));
  return "updated";
}

export function upsertSyncedEvent(db: Db, userId: string, e: SyncedEvent): UpsertResult {
  return upsertRow(
    db,
    "events",
    { user_id: userId, source: e.source, external_id: e.externalId },
    {
      kind: e.kind,
      title: e.title,
      start: e.start,
      end: e.end,
      all_day: e.allDay ? 1 : 0,
      location: e.location ?? null,
      description: e.description ?? null,
      calendar_id: e.calendarId ?? null,
      raw: e.raw ?? null,
    },
  );
}

export function removeEvent(db: Db, userId: string, source: string, externalId: string): void {
  db.prepare("DELETE FROM events WHERE user_id = ? AND source = ? AND external_id = ?").run(userId, source, externalId);
}

/** Delete this user's rows for `source` whose external_id starts with `prefix` and is not in keepIds. */
export function removeMissing(db: Db, userId: string, source: string, prefix: string, keepIds: string[]): number {
  return db
    .prepare(
      `DELETE FROM events WHERE user_id = ? AND source = ? AND source != 'wizard' AND substr(external_id, 1, length(?)) = ?
       AND external_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(userId, source, prefix, prefix, JSON.stringify(keepIds)).changes;
}

export function upsertEmailItem(db: Db, userId: string, m: EmailItemInput): UpsertResult {
  return upsertRow(
    db,
    "email_items",
    { user_id: userId, linked_account_id: m.linkedAccountId, message_id: m.messageId },
    {
      thread_id: m.threadId ?? null,
      sender: m.sender ?? null,
      subject: m.subject ?? null,
      received_at: m.receivedAt ?? null,
      snippet: m.snippet ?? null,
      extracted: m.extracted ?? null,
      link_url: m.linkUrl ?? null,
    },
  );
}

export function upsertAcademicPeriod(db: Db, userId: string, p: AcademicPeriodInput): UpsertResult {
  return db.transaction(() => {
    const result = upsertRow(
      db,
      "academic_periods",
      { user_id: userId, source: p.source, external_id: p.externalId },
      { linked_account_id: p.linkedAccountId ?? null, kind: p.kind, title: p.title, start: p.start, end: p.end },
    );
    upsertSyncedEvent(db, userId, {
      source: "academic",
      externalId: `${p.source}:${p.externalId}`,
      kind: "academic",
      title: p.title,
      start: p.start,
      end: p.end,
      allDay: true,
    });
    return result;
  })();
}

export function removeAcademicPeriod(db: Db, userId: string, source: string, externalId: string): void {
  db.transaction(() => {
    db.prepare("DELETE FROM academic_periods WHERE user_id = ? AND source = ? AND external_id = ?").run(userId, source, externalId);
    removeEvent(db, userId, "academic", `${source}:${externalId}`);
  })();
}
