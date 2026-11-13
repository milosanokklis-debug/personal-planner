process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { getProfile } from "@/lib/memory/profile";
import { applyActions, MAX_ACTIONS } from "@/lib/agent/assistant/actions";

const db = () => getDb();
const apply = (userId: string, actions: unknown) => applyActions(db(), userId, actions);
const count = (table: string, where = "1=1") => (db().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;
const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().replace(/\.\d+Z$/, "Z");
const etDay = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.now() + n * 864e5));

beforeEach(() => {
  migrate(db());
  for (const t of ["questions", "todos", "planned_sessions", "user_profile", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "u2"]) db().prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  db().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('S1','u1','Mine',?,?,'planned',0,'user')`).run(inDays(1), inDays(1.05));
  db().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('S2','u2','Theirs',?,?,'planned',0,'user')`).run(inDays(1), inDays(1.05));
  db().prepare("INSERT INTO todos(id,user_id,title) VALUES('T1','u1','Mine')").run();
  db().prepare("INSERT INTO todos(id,user_id,title) VALUES('T2','u2','Theirs')").run();
});

const rejectedOnly = (r: ReturnType<typeof apply>, reason?: RegExp) => {
  expect(r.applied).toHaveLength(0);
  expect(r.rejected).toHaveLength(1);
  if (reason) expect(r.rejected[0].reason).toMatch(reason);
};

describe("set_routine", () => {
  const ok = { type: "set_routine", name: "lunch", window_start: "12:00", window_end: "13:30", duration_min: 30 };
  it("AC-3.1 set_routine valid: profile updated", () => {
    const r = apply("u1", [ok]);
    expect(r.applied).toHaveLength(1);
    expect(JSON.stringify(getProfile(db(), "u1"))).toContain("13:30");
  });
  const bad: [string, object][] = [
    ["unknown routine", { ...ok, name: "nap" }],
    ["bad HH:MM", { ...ok, window_start: "25:00" }],
    ["end before start", { ...ok, window_start: "14:00", window_end: "13:00" }],
    ["duration too small", { ...ok, duration_min: 1 }],
    ["duration not integer", { ...ok, duration_min: 30.5 }],
    ["days out of range", { ...ok, days: [7] }],
    ["too many days", { ...ok, days: [0, 1, 2, 3, 4, 5, 6, 0] }],
  ];
  for (const [n, a] of bad)
    it(`AC-3.1 set_routine rejects ${n}`, () => {
      const before = JSON.stringify(getProfile(db(), "u1"));
      rejectedOnly(apply("u1", [a]));
      expect(JSON.stringify(getProfile(db(), "u1"))).toBe(before);
    });
});

describe("clear_range", () => {
  it("AC-3.2 clear_range writes one locked user block for the stated ET range", () => {
    const date = etDay(5);
    const r = apply("u1", [{ type: "clear_range", date, from: "09:00", to: "10:30", reason: "Doctor" }]);
    expect(r.applied).toHaveLength(1);
    const row = db().prepare(`SELECT "start", "end", locked, source, category FROM planned_sessions WHERE user_id='u1' AND title='Doctor'`).get() as {
      start: string; end: string; locked: number; source: string; category: string | null;
    };
    expect(row.locked).toBe(1);
    expect(row.source).toBe("user");
    expect(row.category).not.toBe("fixed");
    const et = (s: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(s));
    expect([et(row.start), et(row.end)]).toEqual(["09:00", "10:30"]);
    expect(r.days).toEqual([date]);
  });
  const bad: [string, object][] = [
    ["bad date", { date: "2026-13-45", from: "09:00", to: "10:00", reason: "x" }],
    ["non-date string", { date: "tomorrow", from: "09:00", to: "10:00", reason: "x" }],
    ["to before from", { date: etDay(5), from: "10:00", to: "09:00", reason: "x" }],
    ["bad time", { date: etDay(5), from: "9am", to: "10:00", reason: "x" }],
    ["missing reason", { date: etDay(5), from: "09:00", to: "10:00" }],
    ["date far in past", { date: "2020-01-01", from: "09:00", to: "10:00", reason: "x" }],
    ["date over a year out", { date: etDay(500), from: "09:00", to: "10:00", reason: "x" }],
  ];
  for (const [n, a] of bad)
    it(`AC-3.2 clear_range rejects ${n}`, () => {
      rejectedOnly(apply("u1", [{ type: "clear_range", ...a }]));
      expect(count("planned_sessions", "user_id='u1'")).toBe(1);
    });
});

describe("add_task / update_task", () => {
  it("AC-3.3 add_task valid writes one todo for the user", () => {
    expect(apply("u1", [{ type: "add_task", title: "Write", estimate_min: 30, due_at: inDays(2) }]).applied).toHaveLength(1);
    expect(count("todos", "user_id='u1' AND title='Write'")).toBe(1);
  });
  const bad: [string, object][] = [
    ["empty title", { title: "  " }],
    ["title too long", { title: "x".repeat(201) }],
    ["bad due_at", { title: "a", due_at: "tomorrow" }],
    ["due_at out of range", { title: "a", due_at: "2020-01-01T00:00:00Z" }],
    ["estimate too small", { title: "a", estimate_min: 1 }],
    ["estimate too big", { title: "a", estimate_min: 5000 }],
  ];
  for (const [n, a] of bad)
    it(`AC-3.3 add_task rejects ${n}`, () => {
      rejectedOnly(apply("u1", [{ type: "add_task", ...a }]));
      expect(count("todos", "user_id='u1'")).toBe(1);
    });
  it("AC-3.3 update_task changes own todo", () => {
    expect(apply("u1", [{ type: "update_task", id: "T1", title: "Renamed", estimate_min: 45 }]).applied).toHaveLength(1);
    expect(db().prepare("SELECT title, estimate_min FROM todos WHERE id='T1'").get()).toEqual({ title: "Renamed", estimate_min: 45 });
  });
  it("AC-3.3 update_task with nothing to update is rejected", () => rejectedOnly(apply("u1", [{ type: "update_task", id: "T1" }]), /nothing/));
  it("AC-3.3 update_task invalid field rejected, row unchanged", () => {
    rejectedOnly(apply("u1", [{ type: "update_task", id: "T1", title: "ok", estimate_min: 1 }]));
    expect(db().prepare("SELECT title FROM todos WHERE id='T1'").get()).toEqual({ title: "Mine" });
  });
  it("AC-3.3 update_task unknown id rejected", () => rejectedOnly(apply("u1", [{ type: "update_task", id: "nope", title: "x" }]), /not found/));
  it("AC-3.4 update_task on another user's todo rejected, nothing written", () => {
    const r = apply("u1", [{ type: "update_task", id: "T2", title: "Hijacked" }]);
    rejectedOnly(r);
    expect(db().prepare("SELECT title FROM todos WHERE id='T2'").get()).toEqual({ title: "Theirs" });
  });
});

describe("lock_session / unlock_session", () => {
  it("AC-3.5 lock then unlock own session", () => {
    expect(apply("u1", [{ type: "lock_session", id: "S1" }]).applied).toHaveLength(1);
    expect(db().prepare("SELECT locked FROM planned_sessions WHERE id='S1'").get()).toEqual({ locked: 1 });
    expect(apply("u1", [{ type: "unlock_session", id: "S1" }]).applied).toHaveLength(1);
    expect(db().prepare("SELECT locked FROM planned_sessions WHERE id='S1'").get()).toEqual({ locked: 0 });
  });
  it("AC-3.5 unknown or missing id rejected", () => {
    const r = apply("u1", [{ type: "lock_session", id: "nope" }, { type: "lock_session" }]);
    expect(r.applied).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
  });
  for (const type of ["lock_session", "unlock_session"])
    it(`AC-3.4 ${type} on another user's session rejected, nothing written`, () => {
      db().prepare("UPDATE planned_sessions SET locked=? WHERE id='S2'").run(type === "unlock_session" ? 1 : 0);
      const before = db().prepare("SELECT * FROM planned_sessions WHERE id='S2'").get();
      rejectedOnly(apply("u1", [{ type, id: "S2" }]));
      expect(db().prepare("SELECT * FROM planned_sessions WHERE id='S2'").get()).toEqual(before);
    });
});

describe("answer_question", () => {
  const q = (id: string, user: string) =>
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES(?,?,'other','todo','T1','?')").run(id, user);
  it("AC-3.6 answer own open question marks it answered", () => {
    q("Q1", "u1");
    expect(apply("u1", [{ type: "answer_question", id: "Q1", answer: "optional", text: "fine" }]).applied).toHaveLength(1);
    expect(db().prepare("SELECT status, answer FROM questions WHERE id='Q1'").get()).toEqual({ status: "answered", answer: "optional" });
  });
  it("AC-3.6 invalid answer value rejected, question stays open", () => {
    q("Q1", "u1");
    rejectedOnly(apply("u1", [{ type: "answer_question", id: "Q1", answer: "maybe" }]), /answer/);
    expect(db().prepare("SELECT status FROM questions WHERE id='Q1'").get()).toEqual({ status: "open" });
  });
  it("AC-3.6 already answered rejected", () => {
    q("Q1", "u1");
    apply("u1", [{ type: "answer_question", id: "Q1", answer: "skip" }]);
    rejectedOnly(apply("u1", [{ type: "answer_question", id: "Q1", answer: "required" }]));
  });
  it("AC-3.6 another user's question rejected, stays open", () => {
    q("Q2", "u2");
    rejectedOnly(apply("u1", [{ type: "answer_question", id: "Q2", answer: "skip" }]));
    expect(db().prepare("SELECT status FROM questions WHERE id='Q2'").get()).toEqual({ status: "open" });
  });
  it("AC-3.6 text over 500 chars rejected", () => {
    q("Q1", "u1");
    rejectedOnly(apply("u1", [{ type: "answer_question", id: "Q1", answer: "skip", text: "x".repeat(501) }]));
  });
});

describe("batch rules", () => {
  it("AC-3.7 MAX_ACTIONS cap: extras rejected 'too many actions', first MAX applied", () => {
    const a = Array.from({ length: MAX_ACTIONS + 3 }, (_, i) => ({ type: "add_task", title: `t${i}` }));
    const r = apply("u1", a);
    expect(r.applied).toHaveLength(MAX_ACTIONS);
    expect(r.rejected).toHaveLength(3);
    expect(r.rejected.every((x) => x.reason === "too many actions")).toBe(true);
    expect(count("todos", "user_id='u1' AND title LIKE 't%'")).toBe(MAX_ACTIONS);
  });
  it("AC-3.7 one rejected action does not block siblings; non-object and unknown types rejected", () => {
    const r = apply("u1", [{ type: "add_task", title: "" }, "junk", { type: "explode" }, { type: "add_task", title: "Fine" }]);
    expect(r.applied).toHaveLength(1);
    expect(r.rejected).toHaveLength(3);
    expect(count("todos", "title='Fine'")).toBe(1);
  });
  it("AC-3.7 non-array actions apply nothing", () => {
    const r = apply("u1", "nope");
    expect(r.applied.length + r.rejected.length).toBe(0);
  });
});
