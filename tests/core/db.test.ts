import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDb, upsertEvent } from "@/lib/db";

type Db = ReturnType<typeof openDb>;

const TABLES = [
  "users", "user_settings", "auth_sessions", "totp_credentials", "recovery_codes",
  "trusted_devices", "linked_accounts", "calendars", "events", "email_items",
  "goals", "planned_sessions", "todos", "streaks", "memories", "agent_runs",
];
const NOW = "2026-01-01T00:00:00.000Z";
const U = "u-1";

const tableNames = (db: Db) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
const migrationNames = (db: Db): string[] => {
  if (!tableNames(db).includes("_migrations")) return [];
  return (db.prepare("SELECT name FROM _migrations ORDER BY name").all() as { name: string }[]).map((r) => r.name);
};
const migrationsByRowid = (db: Db): string[] => {
  if (!tableNames(db).includes("_migrations")) return [];
  return (db.prepare("SELECT name FROM _migrations ORDER BY rowid").all() as { name: string }[]).map((r) => r.name);
};
const snapshot = (db: Db) => ({
  schema: db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all(),
  migrations: tableNames(db).includes("_migrations")
    ? db.prepare("SELECT * FROM _migrations ORDER BY rowid").all()
    : null,
});
const tryRun = (db: Db, sql: string, ...p: unknown[]) => {
  try {
    db.prepare(sql).run(...p);
    return null;
  } catch (e) {
    return String(e);
  }
};
const USER_SQL = "INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)";

describe("db layer", () => {
  it("AC-3.1 migrate creates all 16 tables and records core-0001-init.sql", () => {
    const db = openDb(":memory:");
    migrate(db);
    const names = tableNames(db);
    expect(TABLES.filter((t) => !names.includes(t))).toEqual([]);
    expect(migrationNames(db)).toContain("core-0001-init.sql");
  });

  it("AC-3.2 migrate twice is idempotent", () => {
    const db = openDb(":memory:");
    migrate(db);
    const before = snapshot(db);
    expect(before.migrations).not.toBeNull();
    expect((before.migrations as unknown[]).length).toBeGreaterThan(0);
    migrate(db);
    expect(snapshot(db)).toEqual(before);
  });

  it("AC-3.3 applies migrations from a dir in name order, once each", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    writeFileSync(join(dir, "sync-0001-x.sql"), "INSERT INTO a(x) VALUES(1); CREATE TABLE b(y);");
    writeFileSync(join(dir, "core-0001-init.sql"), "CREATE TABLE a(x);");
    const db = openDb(":memory:");
    migrate(db, dir);
    migrate(db, dir);
    expect(migrationsByRowid(db)).toEqual(["core-0001-init.sql", "sync-0001-x.sql"]);
    expect(db.prepare("SELECT x FROM a").all()).toEqual([{ x: 1 }]);
    const names = tableNames(db);
    expect(names).toContain("a");
    expect(names).toContain("b");
  });

  it("AC-3.4 upsertEvent updates the same (user_id, source, external_id)", () => {
    const db = openDb(":memory:");
    migrate(db);
    const base = {
      user_id: U, source: "google", external_id: "x1",
      start: NOW, end: NOW, created_at: NOW, updated_at: NOW,
    };
    const errs: string[] = [];
    const e0 = tryRun(db, USER_SQL, U, "g", "a@b.c", "A", "p", NOW, NOW);
    if (e0) errs.push(e0);
    const e1 = tryRun(db, USER_SQL, "u-2", "g2", "c@d.e", "C", "p", NOW, NOW);
    if (e1) errs.push(e1);
    const T2 = "2026-02-02T00:00:00.000Z";
    const T3 = "2026-02-02T01:00:00.000Z";
    const calls: Record<string, unknown>[] = [
      { id: "e1", title: "old", location: "room 1" },
      { id: "e2", title: "new", start: T2, end: T3, location: "room 2" },
      { id: "e3", source: "ics", title: "other-source" },
      { id: "e4", user_id: "u-2", title: "other-user" },
    ];
    for (const c of calls) {
      try {
        upsertEvent(db, { ...base, ...c } as Parameters<typeof upsertEvent>[1]);
      } catch (e) {
        errs.push(String(e));
      }
    }
    expect(errs).toEqual([]);
    const rows = tableNames(db).includes("events")
      ? db.prepare("SELECT user_id, source, external_id, title, start, end, location FROM events ORDER BY title").all()
      : null;
    expect(rows).toEqual([
      { user_id: U, source: "google", external_id: "x1", title: "new", start: T2, end: T3, location: "room 2" },
      { user_id: U, source: "ics", external_id: "x1", title: "other-source", start: NOW, end: NOW, location: null },
      { user_id: "u-2", source: "google", external_id: "x1", title: "other-user", start: NOW, end: NOW, location: null },
    ]);
  });

  it("AC-3.5 deleting a user cascades to all child tables", () => {
    const db = openDb(":memory:");
    migrate(db);
    const errs: string[] = [];
    const ins = (sql: string, ...p: unknown[]) => {
      const e = tryRun(db, sql, ...p);
      if (e) errs.push(e);
    };
    ins(USER_SQL, U, "g", "a@b.c", "A", "p", NOW, NOW);
    ins("INSERT INTO user_settings(id,user_id,created_at,updated_at) VALUES('r1',?,?,?)", U, NOW, NOW);
    ins("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,updated_at) VALUES('r2',?,'h',?,?,?)", U, NOW, NOW, NOW);
    ins("INSERT INTO totp_credentials(id,user_id,secret_enc,created_at,updated_at) VALUES('r3',?,'s',?,?)", U, NOW, NOW);
    ins("INSERT INTO recovery_codes(id,user_id,code_hash,created_at,updated_at) VALUES('r4',?,'c',?,?)", U, NOW, NOW);
    ins("INSERT INTO trusted_devices(id,user_id,token_hash,expires_at,created_at,updated_at) VALUES('r5',?,'h',?,?,?)", U, NOW, NOW, NOW);
    ins("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('r6',?,'google','x',?,?)", U, NOW, NOW);
    ins("INSERT INTO events(id,user_id,source,external_id,title,start,end,created_at,updated_at) VALUES('r7',?,'google','x','t',?,?,?,?)", U, NOW, NOW, NOW, NOW);
    ins("INSERT INTO goals(id,user_id,kind,title,created_at,updated_at) VALUES('r8',?,'gym','t',?,?)", U, NOW, NOW);
    ins("INSERT INTO todos(id,user_id,title,created_at,updated_at) VALUES('r9',?,'t',?,?)", U, NOW, NOW);
    ins("INSERT INTO planned_sessions(id,user_id,title,start,end,status,created_at,updated_at) VALUES('r10',?,'t',?,?,'planned',?,?)", U, NOW, NOW, NOW, NOW);
    ins("INSERT INTO memories(id,user_id,kind,content,created_at,updated_at) VALUES('r11',?,'decision','c',?,?)", U, NOW, NOW);
    ins("INSERT INTO agent_runs(id,user_id,kind,trigger,status,started_at,created_at,updated_at) VALUES('r12',?,'sync','manual','ok',?,?,?)", U, NOW, NOW, NOW);
    expect(errs).toEqual([]);
    db.prepare("DELETE FROM users WHERE id=?").run(U);
    const children = [
      "user_settings", "auth_sessions", "totp_credentials", "recovery_codes", "trusted_devices",
      "linked_accounts", "events", "goals", "todos", "planned_sessions", "memories", "agent_runs",
    ];
    const counts = Object.fromEntries(
      children.map((t) => [t, (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c]),
    );
    expect(counts).toEqual(Object.fromEntries(children.map((t) => [t, 0])));
  });

  it("AC-3.6 goals.kind CHECK accepts allowed kinds and rejects unknown ones", () => {
    const db = openDb(":memory:");
    migrate(db);
    expect(tableNames(db)).toContain("goals");
    db.prepare(USER_SQL).run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ins = (id: string, kind: string) =>
      db.prepare("INSERT INTO goals(id,user_id,kind,title,created_at,updated_at) VALUES(?,?,?,'t',?,?)").run(id, U, kind, NOW, NOW);
    for (const k of ["personal", "necessity", "job", "work", "homework", "gym", "other"]) {
      expect(() => ins(`ok-${k}`, k)).not.toThrow();
    }
    expect(() => ins("bad", "bogus")).toThrow(/CHECK constraint/);
  });

  it("AC-3.6b memories.kind CHECK accepts allowed kinds and rejects unknown ones", () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare(USER_SQL).run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ins = (id: string, kind: string) =>
      db.prepare("INSERT INTO memories(id,user_id,kind,content,created_at,updated_at) VALUES(?,?,?,'c',?,?)").run(id, U, kind, NOW, NOW);
    for (const k of ["decision", "boundary", "preference"]) {
      expect(() => ins(`ok-${k}`, k)).not.toThrow();
    }
    expect(() => ins("bad", "bogus")).toThrow(/CHECK constraint/);
  });

  it("AC-3.6c agent_runs.kind CHECK accepts allowed kinds and rejects unknown ones", () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare(USER_SQL).run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ins = (id: string, kind: string) =>
      db.prepare("INSERT INTO agent_runs(id,user_id,kind,trigger,status,started_at,created_at,updated_at) VALUES(?,?,?,'manual','ok',?,?,?)").run(id, U, kind, NOW, NOW, NOW);
    for (const k of ["sync", "planner", "scheduled"]) {
      expect(() => ins(`ok-${k}`, k)).not.toThrow();
    }
    expect(() => ins("bad", "bogus")).toThrow(/CHECK constraint/);
  });
});
