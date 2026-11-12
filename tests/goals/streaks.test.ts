import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_DIR, migrate, openDb } from "@/lib/db";

// Modules are imported lazily so each test fails on its own assertion while
// src/lib/streaks does not exist yet (RED phase).
const logic = () => import("@/lib/streaks/logic");
const index = () => import("@/lib/streaks/index");

const days = (from: string, n: number) => {
  const d = new Date(`${from}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d.getTime() + i * 86400000);
    return x.toISOString().slice(0, 10);
  });
};
// 2026-06-10 is a Wednesday; its Monday is 2026-06-08.
const TODAY = "2026-06-10";

describe("AC-2.1 consecutive days and milestones", () => {
  it("AC-2.1 3 days ending today: current=3, milestone=3", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-06-08", 3)), TODAY);
    expect(r.current).toBe(3);
    expect(r.milestone).toBe(3);
  });
  it("AC-2.1 7 days gives milestone 7", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-06-04", 7)), TODAY);
    expect(r.current).toBe(7);
    expect(r.milestone).toBe(7);
  });
  it("AC-2.1 30 days gives milestone 30", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-05-12", 30)), TODAY);
    expect(r.current).toBe(30);
    expect(r.milestone).toBe(30);
  });
  it("AC-2.1 2 days gives milestone null", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-06-09", 2)), TODAY);
    expect(r.current).toBe(2);
    expect(r.milestone).toBeNull();
  });
});

describe("AC-2.1 more", () => {
  it("AC-2.1 10 days gives milestone 7", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-06-01", 10)), TODAY);
    expect(r.current).toBe(10);
    expect(r.milestone).toBe(7);
  });
  it("AC-2.1 31 days gives milestone 30", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(days("2026-05-11", 31)), TODAY);
    expect(r.current).toBe(31);
    expect(r.milestone).toBe(30);
  });
  it("AC-2.1 best reports an earlier longer run", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set([...days("2026-05-01", 5), "2026-06-09", "2026-06-10"]), TODAY);
    expect(r.current).toBe(2);
    expect(r.best).toBe(5);
  });
});

describe("AC-2.2 not broken until the day ends", () => {
  it("AC-2.2 today empty but yesterday done keeps current", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(["2026-06-08", "2026-06-09"]), TODAY);
    expect(r.current).toBe(2);
    expect(r.lastDay).toBe("2026-06-09");
  });
  it("AC-2.2 yesterday was a bridged miss: freeze keeps current 5", async () => {
    const { computeStreak } = await logic();
    // Mon 06-01..Fri 06-05 done, Sat 06-06 missed (freeze free), today Sun 06-07 empty
    const r = computeStreak(new Set(days("2026-06-01", 5)), "2026-06-07");
    expect(r.current).toBe(5);
    expect(r.frozenDays).toEqual(["2026-06-06"]);
  });
  it("AC-2.2 second miss in the same week with today empty gives 0", async () => {
    const { computeStreak } = await logic();
    // Tue 06-02 missed (freeze used), Sat 06-06 missed too, today Sun 06-07 empty
    const r = computeStreak(new Set(["2026-06-01", "2026-06-03", "2026-06-04", "2026-06-05"]), "2026-06-07");
    expect(r.current).toBe(0);
  });
});

describe("AC-2.3 weekly freeze (Monday-start)", () => {
  it("AC-2.3 one missed day is bridged and recorded", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(["2026-06-08", "2026-06-10"]), TODAY);
    expect(r.current).toBe(2);
    expect(r.frozenDays).toEqual(["2026-06-09"]);
    expect(r.freezeUsedWeek).toBe("2026-06-08");
  });
  it("AC-2.3 misses on Sun and the next Tue are in different weeks: both bridged", async () => {
    const { computeStreak } = await logic();
    const set = new Set([...days("2026-06-01", 6), "2026-06-08", "2026-06-10"]);
    const r = computeStreak(set, TODAY);
    expect(r.current).toBe(8);
    expect(r.frozenDays).toEqual(["2026-06-07", "2026-06-09"]);
    expect(r.freezeUsedWeek).toBe("2026-06-08");
  });
  it("AC-2.3 misses in two consecutive weeks are both bridged", async () => {
    const { computeStreak } = await logic();
    const set = new Set([...days("2026-06-01", 4), "2026-06-06", "2026-06-07", "2026-06-09", "2026-06-10"]);
    const r = computeStreak(set, TODAY);
    expect(r.current).toBe(8);
    expect(r.frozenDays).toEqual(["2026-06-05", "2026-06-08"]);
  });
  it("AC-2.3 second miss in same week resets", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(["2026-06-08", "2026-06-10", "2026-06-12"]), "2026-06-12");
    expect(r.current).toBe(1);
  });
  it("AC-2.3 two consecutive misses reset", async () => {
    const { computeStreak } = await logic();
    const r = computeStreak(new Set(["2026-06-08", "2026-06-11"]), "2026-06-11");
    expect(r.current).toBe(1);
  });
});

describe("AC-2.4 ET day boundaries", () => {
  it("AC-2.4 spring forward 2026-03-08", async () => {
    const { etDay } = await logic();
    expect(etDay("2026-03-09T03:30:00Z")).toBe("2026-03-08");
    expect(etDay("2026-03-09T05:30:00Z")).toBe("2026-03-09");
    expect(etDay("2026-03-08T04:59:00Z")).toBe("2026-03-07");
    expect(etDay("2026-03-08T05:00:00Z")).toBe("2026-03-08");
  });
  it("AC-2.4 fall back 2026-11-01", async () => {
    const { etDay } = await logic();
    expect(etDay("2026-11-01T03:59:00Z")).toBe("2026-10-31");
    expect(etDay("2026-11-01T04:30:00Z")).toBe("2026-11-01");
    expect(etDay("2026-11-02T04:30:00Z")).toBe("2026-11-01");
    expect(etDay("2026-11-02T05:30:00Z")).toBe("2026-11-02");
  });
  it("AC-2.4 EDT vs EST offset: 04:30Z on 03-09 is 00:30 EDT", async () => {
    const { etDay } = await logic();
    expect(etDay("2026-03-09T04:30:00Z")).toBe("2026-03-09");
  });
  it("AC-2.4 00:30 ET counts for that day", async () => {
    const { etDay } = await logic();
    expect(etDay("2026-06-10T04:30:00Z")).toBe("2026-06-10");
  });
});

describe("AC-2.5 recomputeStreaks", () => {
  const U = "u-1";
  const setup = () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "g", "a@b.c");
    for (const g of ["ga", "gb"])
      db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES(?,?,'personal',?)").run(g, U, g);
    return db;
  };
  let n = 0;
  const done = (db: ReturnType<typeof openDb>, goal: string, day: string | null) =>
    db
      .prepare("INSERT INTO todos(id,user_id,goal_id,title,done_at) VALUES(?,?,?,'t',?)")
      .run(`t-${++n}`, U, goal, day ? `${day}T16:00:00.000Z` : null);
  const doneAt = (db: ReturnType<typeof openDb>, user: string, goal: string | null, at: string) =>
    db
      .prepare("INSERT INTO todos(id,user_id,goal_id,title,done_at) VALUES(?,?,?,'t',?)")
      .run(`t-${++n}`, user, goal, at);
  type UserRow = { goal_id: string | null; current: number; best: number; last_day: string | null; freeze_used_week: string | null };
  const rows = (db: ReturnType<typeof openDb>) =>
    db
      .prepare(
        `SELECT goal_id, "current", best, last_day, freeze_used_week FROM streaks WHERE user_id=? ORDER BY COALESCE(goal_id,'')`,
      )
      .all(U);

  it("AC-2.5 writes a user row and one row per goal", async () => {
    const { recomputeStreaks } = await index();
    const db = setup();
    for (const d of ["2026-06-08", "2026-06-09", "2026-06-10"]) done(db, "ga", d);
    done(db, "gb", "2026-06-10");
    recomputeStreaks(db, U, TODAY);
    const r = rows(db) as { goal_id: string | null; current: number }[];
    expect(r.map((x) => [x.goal_id, x.current])).toEqual([
      [null, 3],
      ["ga", 3],
      ["gb", 1],
    ]);
  });
  it("AC-2.5 running twice gives identical rows", async () => {
    const { recomputeStreaks } = await index();
    const db = setup();
    done(db, "ga", "2026-06-09");
    done(db, "ga", "2026-06-10");
    recomputeStreaks(db, U, TODAY);
    const first = rows(db);
    recomputeStreaks(db, U, TODAY);
    expect(first.length).toBe(3);
    expect(rows(db)).toEqual(first);
  });
  it("AC-2.5 unchecking lowers current but best never decreases", async () => {
    const { recomputeStreaks } = await index();
    const db = setup();
    for (const d of ["2026-06-08", "2026-06-09", "2026-06-10"]) done(db, "ga", d);
    recomputeStreaks(db, U, TODAY);
    db.prepare("UPDATE todos SET done_at=NULL WHERE done_at LIKE '2026-06-10%'").run();
    recomputeStreaks(db, U, TODAY);
    const user = (rows(db) as UserRow[]).find((x) => x.goal_id === null);
    expect(user?.current).toBe(2);
    expect(user?.best).toBe(3);
    expect(user?.last_day).toBe("2026-06-09");
    expect(user?.freeze_used_week).toBeNull();
  });
  it("AC-2.5 a done_at of 02:00Z counts for the previous ET day", async () => {
    const { recomputeStreaks } = await index();
    const db = setup();
    doneAt(db, U, "ga", "2026-06-10T02:00:00.000Z");
    recomputeStreaks(db, U, TODAY);
    const user = (rows(db) as UserRow[]).find((x) => x.goal_id === null);
    expect(user?.last_day).toBe("2026-06-09");
    expect(user?.current).toBe(1);
  });
  it("AC-2.5 ignores other users and loose todos count only for the user row", async () => {
    const { recomputeStreaks } = await index();
    const db = setup();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u-2','g2','x@y.z')").run();
    db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('gx','u-2','personal','gx')").run();
    doneAt(db, "u-2", "gx", "2026-06-09T16:00:00.000Z");
    doneAt(db, "u-2", "gx", "2026-06-10T16:00:00.000Z");
    doneAt(db, U, null, "2026-06-10T16:00:00.000Z");
    recomputeStreaks(db, U, TODAY);
    const r = rows(db) as UserRow[];
    expect(r.map((x) => [x.goal_id, x.current])).toEqual([
      [null, 1],
      ["ga", 0],
      ["gb", 0],
    ]);
    const other = db.prepare("SELECT COUNT(*) AS c FROM streaks WHERE user_id='u-2'").get() as { c: number };
    expect(other.c).toBe(0);
  });
  it("AC-2.5 migration enforces one streak row per (user, goal), NULL goal included", () => {
    const db = setup();
    const ins = (id: string, goal: string | null) =>
      db.prepare("INSERT INTO streaks(id,user_id,goal_id) VALUES(?,?,?)").run(id, U, goal);
    ins("s1", null);
    expect(() => ins("s2", null)).toThrow();
    ins("s3", "ga");
    expect(() => ins("s4", "ga")).toThrow();
  });
  it("AC-2.5 migration dedupe keeps the highest best per (user, goal)", () => {
    const dir = join(MIGRATIONS_DIR);
    const db = openDb(":memory:");
    db.exec(readFileSync(join(dir, "core-0001-init.sql"), "utf8"));
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "g", "a@b.c");
    db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('ga',?,'personal','ga')").run(U);
    const ins = (id: string, goal: string | null, best: number) =>
      db.prepare("INSERT INTO streaks(id,user_id,goal_id,best) VALUES(?,?,?,?)").run(id, U, goal, best);
    ins("s1", null, 1);
    ins("s2", null, 9);
    ins("s3", "ga", 2);
    ins("s4", "ga", 5);
    db.exec(readFileSync(join(dir, "goals-0001-streak-unique.sql"), "utf8"));
    const r = db
      .prepare("SELECT goal_id, best FROM streaks WHERE user_id=? ORDER BY COALESCE(goal_id,'')")
      .all(U);
    expect(r).toEqual([
      { goal_id: null, best: 9 },
      { goal_id: "ga", best: 5 },
    ]);
  });
});
