import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { getTodayView } from "@/lib/todos";

const NOW = new Date("2026-11-12T15:00:00Z"); // Thursday 10:00 ET
type Db = ReturnType<typeof openDb>;
const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run("u", "g", "u@x.test", "u", "p");
  return db;
};
const sess = (db: Db, title: string, start: string, end: string, status = "planned") => {
  const id = randomUUID();
  db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,0,'agent')`).run(id, "u", title, start, end, status);
  return id;
};
const todo = (db: Db, sid: string, title: string) =>
  db.prepare("INSERT INTO todos(id,user_id,session_id,title) VALUES(?,?,?,?)").run(randomUUID(), "u", sid, title);

describe("getTodayView sessions", () => {
  it("AC-3.2 hides skipped sessions, shows moved ones, keeps empty planned ones", () => {
    const db = setup();
    const a = sess(db, "Planned", "2026-11-12T18:00:00Z", "2026-11-12T19:00:00Z");
    sess(db, "Skipped", "2026-11-12T19:00:00Z", "2026-11-12T20:00:00Z", "skipped");
    const m = sess(db, "Moved", "2026-11-12T20:00:00Z", "2026-11-12T21:00:00Z", "moved");
    const v = getTodayView(db, "u", NOW);
    expect(v.groups.map((g) => g.key)).toEqual([a, m]);
    expect(v.groups.map((g) => g.todos)).toEqual([[], []]);
  });

  it("AC-3.3 ET day boundaries: 00:30 and 23:30 today in, 00:30 tomorrow out", () => {
    const db = setup();
    const a = sess(db, "Early", "2026-11-12T05:30:00Z", "2026-11-12T06:00:00Z"); // 00:30 ET
    const b = sess(db, "Late", "2026-11-13T04:30:00Z", "2026-11-13T05:00:00Z"); // 23:30 ET
    sess(db, "Tomorrow", "2026-11-13T05:30:00Z", "2026-11-13T06:00:00Z"); // 00:30 ET next day
    todo(db, a, "ta");
    todo(db, b, "tb");
    const v = getTodayView(db, "u", NOW);
    expect(v.groups.map((g) => g.key)).toEqual([a, b]);
    expect(v.groups.map((g) => g.todos.map((t) => t.title))).toEqual([["ta"], ["tb"]]);
  });

  it("AC-3.5 a todo linked to a session tomorrow (ET) is not on today's view", () => {
    const db = setup();
    const t = sess(db, "Tomorrow", "2026-11-13T15:00:00Z", "2026-11-13T16:00:00Z");
    todo(db, t, "tt");
    const v = getTodayView(db, "u", NOW);
    expect(v.groups.flatMap((g) => g.todos.map((x) => x.title))).not.toContain("tt");
    expect(v.groups.map((g) => g.key)).not.toContain("unscheduled");
  });

  it("AC-3.6 the same todo appears in its session group once that day is today", () => {
    const db = setup();
    const t = sess(db, "Tomorrow", "2026-11-13T15:00:00Z", "2026-11-13T16:00:00Z");
    todo(db, t, "tt");
    const v = getTodayView(db, "u", new Date("2026-11-13T15:00:00Z"));
    expect(v.groups.map((g) => g.key)).toEqual([t]);
    expect(v.groups[0].todos.map((x) => x.title)).toEqual(["tt"]);
  });
});

describe("getTodayView open overdue visibility", () => {
  const loose = (db: Db, title: string, due: string | null, created: string, dueAt: string | null = null) =>
    db.prepare("INSERT INTO todos(id,user_id,title,due,due_at,created_at) VALUES(?,?,?,?,?,?)").run(randomUUID(), "u", title, due, dueAt, created);
  const titles = (v: ReturnType<typeof getTodayView>, key: string) => v.groups.find((g) => g.key === key)?.todos.map((t) => t.title);

  it("an open to-do created today with a past due_at stays visible", () => {
    const db = setup();
    loose(db, "late", null, "2026-11-12T14:00:00Z", "2026-11-10T20:00:00Z");
    const v = getTodayView(db, "u", NOW);
    expect(v.groups.flatMap((g) => g.todos.map((t) => t.title))).toEqual(["late"]);
  });
});
