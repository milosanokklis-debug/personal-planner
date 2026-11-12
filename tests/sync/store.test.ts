import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import {
  removeAcademicPeriod,
  removeEvent,
  removeMissing,
  upsertAcademicPeriod,
  upsertEmailItem,
  upsertSyncedEvent,
} from "@/lib/integrations/store";

type Db = ReturnType<typeof openDb>;

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const U1 = "u-1";
const U2 = "u-2";
const ACC1 = "acc-1";
const ACC2 = "acc-2";

type Col = { name: string; notnull: number; dflt_value: string | null };
const cols = (db: Db, t: string) => db.prepare(`PRAGMA table_info(${t})`).all() as Col[];
const rows = (db: Db, sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Record<string, unknown>[];

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const [u, acc] of [[U1, ACC1], [U2, ACC2]]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(u, `g-${u}`, `${u}@x.y`, "N", "p", T0, T0);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
      .run(acc, u, T0, T0);
  }
  return db;
}

const ev = (o: Record<string, unknown> = {}) => ({
  source: "canvas", externalId: "e1", kind: "event" as const, title: "T",
  start: T0, end: T1, raw: '{"a":1}', ...o,
});
const mail = (o: Record<string, unknown> = {}) => ({
  linkedAccountId: ACC1, messageId: "m1", threadId: "t1", sender: "a@b.c", subject: "S",
  receivedAt: T0, snippet: "snip", extracted: '{"x":1}', linkUrl: "https://e.x/1", ...o,
});
const period = (o: Record<string, unknown> = {}) => ({
  source: "canvas", externalId: "p1", kind: "term" as const, title: "Fall",
  start: "2026-09-01", end: "2026-12-15", ...o,
});

describe("sync store", () => {
  let db: Db;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T0));
    db = setup();
  });
  afterEach(() => vi.useRealTimers());

  it("AC-1.1 migrated schema has events.kind, email_items.link_url, academic_periods", () => {
    const kind = cols(db, "events").find((c) => c.name === "kind");
    expect(kind?.notnull).toBe(1);
    expect(kind?.dflt_value).toBe("'event'");
    db.prepare("INSERT INTO events(id,user_id,source,external_id,\"start\",\"end\") VALUES('d',?,'s','x',?,?)").run(U1, T0, T1);
    expect(rows(db, "SELECT kind FROM events WHERE id='d'")).toEqual([{ kind: "event" }]);
    expect(() => db.prepare("UPDATE events SET kind='bogus' WHERE id='d'").run()).toThrow(/CHECK constraint/);
    for (const k of ["assignment", "academic"]) {
      expect(() => db.prepare("UPDATE events SET kind=? WHERE id='d'").run(k)).not.toThrow();
    }
    expect(cols(db, "email_items").map((c) => c.name)).toContain("link_url");

    const names = cols(db, "academic_periods").map((c) => c.name);
    for (const n of ["id", "user_id", "linked_account_id", "kind", "title", "start", "end", "source", "external_id", "created_at", "updated_at"]) {
      expect(names).toContain(n);
    }
    const ins = (id: string, k: string, ext: string) =>
      db.prepare("INSERT INTO academic_periods(id,user_id,kind,title,\"start\",\"end\",source,external_id) VALUES(?,?,?,'t','2026-01-01','2026-01-02','s',?)").run(id, U1, k, ext);
    for (const k of ["term", "break", "holiday", "finals"]) expect(() => ins(`ok-${k}`, k, k)).not.toThrow();
    expect(() => ins("bad", "bogus", "b")).toThrow(/CHECK constraint/);
    expect(() => ins("dup", "term", "term")).toThrow(/UNIQUE constraint/);
  });

  it("AC-1.2 same event twice is one row, unchanged, updated_at stays", () => {
    expect(upsertSyncedEvent(db, U1, ev())).toBe("inserted");
    vi.setSystemTime(new Date(T1));
    expect(upsertSyncedEvent(db, U1, ev())).toBe("unchanged");
    const r = rows(db, "SELECT title, kind, raw, updated_at FROM events");
    expect(r).toEqual([{ title: "T", kind: "event", raw: '{"a":1}', updated_at: T0 }]);
  });

  it("AC-1.2 changed content returns updated and bumps updated_at", () => {
    upsertSyncedEvent(db, U1, ev());
    vi.setSystemTime(new Date(T1));
    expect(upsertSyncedEvent(db, U1, ev({ title: "New", kind: "assignment" }))).toBe("updated");
    expect(rows(db, "SELECT title, kind, updated_at, created_at FROM events")).toEqual([
      { title: "New", kind: "assignment", updated_at: T1, created_at: T0 },
    ]);
  });

  it("AC-1.3 removeEvent deletes the row; removing a missing one is a no-op", () => {
    upsertSyncedEvent(db, U1, ev());
    upsertSyncedEvent(db, U1, ev({ externalId: "e2" }));
    removeEvent(db, U1, "canvas", "e1");
    expect(rows(db, "SELECT external_id FROM events")).toEqual([{ external_id: "e2" }]);
    expect(() => removeEvent(db, U1, "canvas", "nope")).not.toThrow();
    expect(rows(db, "SELECT external_id FROM events")).toEqual([{ external_id: "e2" }]);
  });

  it("AC-1.3 removeMissing removes only this user's prefixed rows not in keepIds", () => {
    for (const id of ["cal:a", "cal:b", "cal:c", "other:z"]) upsertSyncedEvent(db, U1, ev({ externalId: id }));
    upsertSyncedEvent(db, U1, ev({ source: "ics", externalId: "cal:a" }));
    upsertSyncedEvent(db, U2, ev({ externalId: "cal:b" }));
    expect(removeMissing(db, U1, "canvas", "cal:", ["cal:a"])).toBe(2);
    expect(rows(db, "SELECT user_id, source, external_id FROM events ORDER BY user_id, source, external_id")).toEqual([
      { user_id: U1, source: "canvas", external_id: "cal:a" },
      { user_id: U1, source: "canvas", external_id: "other:z" },
      { user_id: U1, source: "ics", external_id: "cal:a" },
      { user_id: U2, source: "canvas", external_id: "cal:b" },
    ]);
    expect(removeMissing(db, U1, "canvas", "cal:", ["cal:a"])).toBe(0);
  });

  it("AC-1.4 email items are idempotent per (account, message)", () => {
    expect(upsertEmailItem(db, U1, mail())).toBe("inserted");
    vi.setSystemTime(new Date(T1));
    expect(upsertEmailItem(db, U1, mail())).toBe("unchanged");
    expect(rows(db, "SELECT updated_at FROM email_items")).toEqual([{ updated_at: T0 }]);
    expect(upsertEmailItem(db, U1, mail({ subject: "S2", linkUrl: "https://e.x/2" }))).toBe("updated");
    expect(rows(db, "SELECT subject, link_url, sender, thread_id, snippet, extracted, received_at, updated_at FROM email_items")).toEqual([
      { subject: "S2", link_url: "https://e.x/2", sender: "a@b.c", thread_id: "t1", snippet: "snip", extracted: '{"x":1}', received_at: T0, updated_at: T1 },
    ]);
  });

  it("AC-1.4 academic periods are idempotent and mirror an all-day academic event", () => {
    expect(upsertAcademicPeriod(db, U1, period())).toBe("inserted");
    expect(rows(db, "SELECT source, kind, all_day, external_id, title, \"start\", \"end\" FROM events")).toEqual([
      { source: "academic", kind: "academic", all_day: 1, external_id: "canvas:p1", title: "Fall", start: "2026-09-01", end: "2026-12-15" },
    ]);
    vi.setSystemTime(new Date(T1));
    expect(upsertAcademicPeriod(db, U1, period())).toBe("unchanged");
    expect(rows(db, "SELECT updated_at FROM academic_periods")).toEqual([{ updated_at: T0 }]);
    expect(rows(db, "SELECT COUNT(*) c FROM events")).toEqual([{ c: 1 }]);
    expect(upsertAcademicPeriod(db, U1, period({ title: "Autumn", end: "2026-12-20" }))).toBe("updated");
    expect(rows(db, "SELECT title, \"end\", updated_at FROM academic_periods")).toEqual([
      { title: "Autumn", end: "2026-12-20", updated_at: T1 },
    ]);
    expect(rows(db, "SELECT title, \"end\" FROM events WHERE source='academic'")).toEqual([
      { title: "Autumn", end: "2026-12-20" },
    ]);
  });

  it("AC-1.4 removeAcademicPeriod removes the period and its mirror event", () => {
    upsertAcademicPeriod(db, U1, period());
    upsertAcademicPeriod(db, U1, period({ externalId: "p2" }));
    removeAcademicPeriod(db, U1, "canvas", "p1");
    expect(rows(db, "SELECT external_id FROM academic_periods")).toEqual([{ external_id: "p2" }]);
    expect(rows(db, "SELECT external_id FROM events")).toEqual([{ external_id: "canvas:p2" }]);
    expect(() => removeAcademicPeriod(db, U1, "canvas", "p1")).not.toThrow();
  });

  it("AC-1.5 users with identical external ids never touch each other", () => {
    upsertSyncedEvent(db, U1, ev({ title: "one" }));
    upsertSyncedEvent(db, U2, ev({ title: "two" }));
    upsertEmailItem(db, U1, mail());
    upsertEmailItem(db, U2, mail({ linkedAccountId: ACC2, subject: "other" }));
    upsertAcademicPeriod(db, U1, period());
    upsertAcademicPeriod(db, U2, period({ title: "Theirs" }));

    expect(upsertSyncedEvent(db, U2, ev({ title: "two" }))).toBe("unchanged");
    removeEvent(db, U1, "canvas", "e1");
    removeAcademicPeriod(db, U1, "canvas", "p1");
    removeMissing(db, U1, "canvas", "", []);

    expect(rows(db, "SELECT user_id, title FROM events ORDER BY user_id, title")).toEqual([
      { user_id: U2, title: "Theirs" },
      { user_id: U2, title: "two" },
    ]);
    expect(rows(db, "SELECT user_id, subject FROM email_items ORDER BY user_id")).toEqual([
      { user_id: U1, subject: "S" },
      { user_id: U2, subject: "other" },
    ]);
    expect(rows(db, "SELECT user_id, title FROM academic_periods")).toEqual([{ user_id: U2, title: "Theirs" }]);
  });
});
