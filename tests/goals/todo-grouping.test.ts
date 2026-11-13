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
const sess = (db: Db, title: string, start: string, end: string) => {
  const id = randomUUID();
  db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,'planned',0,'agent')`).run(id, "u", title, start, end);
  return id;
};
const loose = (db: Db, title: string, due: string | null, carriedFrom: string | null = null, sid: string | null = null) => {
  const id = randomUUID();
  db.prepare("INSERT INTO todos(id,user_id,session_id,title,due,carried_from) VALUES(?,?,?,?,?,?)").run(id, "u", sid, title, due, carriedFrom);
  return id;
};

const seed = () => {
  const db = setup();
  const s1 = sess(db, "Morning", "2026-11-12T14:00:00Z", "2026-11-12T15:00:00Z");
  const s2 = sess(db, "Afternoon", "2026-11-12T18:00:00Z", "2026-11-12T19:00:00Z");
  loose(db, "in session", null, null, s1);
  loose(db, "later", "2026-11-15");
  loose(db, "soon", "2026-11-14");
  const c = loose(db, "carried", "2026-11-13", "old-todo-id");
  loose(db, "undated", null);
  return { db, s1, s2, c };
};

describe("getTodayView grouping", () => {
  it("AC-3.1 groups: sessions, then due dates ascending, then No due date", () => {
    const { db, s1, s2 } = seed();
    const v = getTodayView(db, "u", NOW);
    expect(v.groups.map((g) => g.key)).toEqual([s1, s2, "due-2026-11-13", "due-2026-11-14", "due-2026-11-15", "no-due"]);
    expect(v.groups.map((g) => g.title)).toEqual(["Morning", "Afternoon", "Due Nov 13", "Due Nov 14", "Due Nov 15", "No due date"]);
    const titles = v.groups.map((g) => g.title);
    expect(titles).not.toContain("Anytime today");
    expect(titles).not.toContain("Carried over");
    const todoTitles = (key: string) => v.groups.find((g) => g.key === key)?.todos.map((t) => t.title);
    expect(todoTitles(s1)).toEqual(["in session"]);
    expect(todoTitles("due-2026-11-13")).toEqual(["carried"]);
    expect(todoTitles("due-2026-11-14")).toEqual(["soon"]);
    expect(todoTitles("due-2026-11-15")).toEqual(["later"]);
    expect(todoTitles("no-due")).toEqual(["undated"]);
  });

  it("AC-3.2b rolled-over overdue to-do lands in today's due group, not 'Carried over'", () => {
    const db = setup();
    const orig = loose(db, "overdue", "2026-11-10");
    const v = getTodayView(db, "u", NOW);
    const g = v.groups.find((x) => x.key === "due-2026-11-12");
    expect(g?.title).toBe("Due Nov 12");
    expect(g?.todos.map((t) => t.title)).toEqual(["overdue"]);
    expect(g?.todos[0].carried_from).toBe(orig);
    expect(v.groups.map((x) => x.title)).not.toContain("Carried over");
  });

  it("AC-3.2 carried-over to-do sits in its due-date group with carried_from set", () => {
    const { db } = seed();
    const g = getTodayView(db, "u", NOW).groups.find((x) => x.key === "due-2026-11-13");
    expect(g?.todos.map((t) => t.title)).toEqual(["carried"]);
    expect(g?.todos[0].carried_from).toBe("old-todo-id");
  });
});
