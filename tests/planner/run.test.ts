import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";
import { seedTaskBlocks } from "../fixtures/judgment/week";

// runPlanner end to end through runForUser with the fake claude CLI (never the real one). The extractor and reviewer
// fail in these tests (exit-nonzero), so the rule-based fallback path runs; the judgment path itself is covered by
// tests/planner/judgment-run.test.ts. Step 5 replaced the old LLM add/move/drop tests (AC-4.1, 4.3, 4.4, 4.6) with it.

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
type Summary = { mode: string; agent: string; added: number; warnings: string[]; error?: string };
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-11-12T15:00:00.000Z"); // Thursday 10:00 ET
const FAKE = join(process.cwd(), "tests/fixtures/planner/fake-claude.mjs");

let dir: string;
let argsFile: string;
const saved = { ...process.env };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "planner-run-"));
  copyFileSync(FAKE, join(dir, "fake-claude.mjs"));
  chmodSync(join(dir, "fake-claude.mjs"), 0o755);
  argsFile = join(dir, "args.json");
  process.env.PLANNER_CLAUDE_BIN = join(dir, "fake-claude.mjs");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
});
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
  vi.doUnmock("@/lib/integrations");
  vi.doUnmock("@/lib/memory");
});

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run(A, `g-${A}`, `${A}@x.test`, A, "p");
  db.prepare("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(A); // finished setup wizard: plan everything
  seedTaskBlocks(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
};
const goal = (db: Db, o: Row = {}) => {
  const id = (o.id as string) ?? randomUUID();
  db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,preferred_times,priority) VALUES(?,?,?,?,?,?,?,?)").run(
    id, A, o.kind ?? "gym", o.title ?? "Gym", o.duration ?? 60, o.frequency === undefined ? "3x/week" : o.frequency, o.pref ?? null, 1,
  );
  return id;
};
const sess = (db: Db, o: Row) => {
  const id = (o.id as string) ?? randomUUID();
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, A, o.goal ?? null, o.title ?? "S", o.start, o.end, o.status ?? "planned", o.locked ?? 0, o.source ?? "deterministic", o.category ?? "fixed");
  return id;
};
const event = (db: Db, o: Row = {}) => {
  const id = randomUUID();
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?)`).run(
    id, A, "google", id, o.title ?? "Lecture", o.start ?? "2026-11-13T12:00:00.000Z", o.end ?? "2026-11-13T13:00:00.000Z", "{}",
  );
  return id;
};

const noSync = async () => ({ status: "skipped" as const });
const run = async (db: Db, now = NOW) => {
  const id = await runForUser(USER, "manual", { db, now: () => now, runSync: noSync });
  const r = db.prepare("SELECT * FROM agent_runs WHERE id=?").get(id) as { status: string; summary: string };
  const s = JSON.parse(r.summary) as { planner: { status: string; summary?: Summary } };
  return { run: r, status: s.planner.status, summary: s.planner.summary ?? ({} as Summary) };
};
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start"', A);
const spawned = () => existsSync(argsFile);

describe("planner run (fallback path)", () => {
  it("AC-5.2 extractor and reviewer unavailable: sessions are placed, no agent sessions, status ok with warnings", async () => {
    const db = setup();
    goal(db);
    const r = await run(db);
    expect(r.run.status).toBe("ok");
    expect(r.summary).toMatchObject({ mode: "patch", agent: "fallback" });
    expect(r.summary.warnings.join(" ")).toMatch(/extractor/i);
    expect(r.summary.warnings.join(" ")).toMatch(/reviewer/i);
    const s = sessions(db);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((x) => x.source === "deterministic" && x.category)).toBe(true);
  });

  it("AC-5.7 unchanged data: second run skipped and nothing spawned; a new event runs it again", async () => {
    const db = setup();
    goal(db);
    expect((await run(db)).status).toBe("ok");
    expect(spawned()).toBe(true);
    rmSync(argsFile);
    expect((await run(db, new Date(NOW.getTime() + 60_000))).status).toBe("skipped");
    expect(spawned()).toBe(false);
    event(db, { start: "2026-11-14T12:00:00.000Z", end: "2026-11-14T13:00:00.000Z" });
    expect((await run(db, new Date(NOW.getTime() + 120_000))).status).toBe("ok");
    expect(spawned()).toBe(true);
  });

  it("AC-5.4 locked, done, user-source and past sessions are byte-identical after a run", async () => {
    const db = setup();
    const ids = [
      sess(db, { title: "Locked", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", locked: 1 }),
      sess(db, { title: "Done", start: "2026-11-13T17:00:00.000Z", end: "2026-11-13T18:00:00.000Z", status: "done" }),
      sess(db, { title: "Mine", start: "2026-11-14T15:00:00.000Z", end: "2026-11-14T16:00:00.000Z", source: "user" }),
      sess(db, { title: "Past", start: "2026-11-11T14:00:00.000Z", end: "2026-11-11T15:00:00.000Z" }),
    ];
    const snap = () => ids.map((id) => db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id));
    const before = snap();
    expect((await run(db)).status).toBe("ok");
    expect(snap()).toEqual(before);
  });

  it("AC-5.2 a session of another user is never touched", async () => {
    const db = setup();
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES('u-b','g-b','b@x.test','b','p')").run();
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES('other','u-b','Theirs','2026-11-14T15:00:00.000Z','2026-11-14T16:00:00.000Z','planned',0,'deterministic','task')`).run();
    await run(db);
    expect(db.prepare("SELECT title FROM planned_sessions WHERE id='other'").get()).toEqual({ title: "Theirs" });
  });
});

describe("weekly copy", () => {
  const SUN = new Date("2026-11-15T23:00:00.000Z"); // Sunday 18:00 ET
  const MON = new Date("2026-11-16T15:00:00.000Z"); // Monday 10:00 ET, Sunday run missed
  const NEXT = "2026-11-16T05:00:00.000Z"; // next week's Monday 00:00 ET
  const copiesOf = (db: Db, from = NEXT) => sessions(db).filter((x) => (x.start as string) >= from && x.category === "fixed");
  const lastWeek = (db: Db) =>
    (db.prepare("SELECT last_weekly_week FROM planner_state WHERE user_id=?").get(A) as { last_weekly_week: string | null } | undefined)?.last_weekly_week;
  const period = (db: Db, kind: string, start: string, end: string) =>
    db.prepare(`INSERT INTO academic_periods(id,user_id,kind,title,"start","end") VALUES(?,?,?,?,?,?)`).run(randomUUID(), A, kind, kind, start, end);

  it("AC-5.5 Sunday 17:59 ET does not build next week", async () => {
    const db = setup();
    const job = goal(db, { kind: "job", title: "Shift", frequency: "weekly" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z" });
    const r = await run(db, new Date("2026-11-15T22:59:00.000Z")); // 17:59 ET
    expect(r.summary.mode).not.toBe("weekly");
    expect(copiesOf(db)).toHaveLength(0);
  });

  it("AC-5.5 Sunday 18:00 ET copies last week's fixed commitments and work blocks only, once, keeping locked and source", async () => {
    const db = setup();
    const job = goal(db, { kind: "job", title: "Shift", frequency: "weekly" });
    const gym = goal(db, { kind: "gym", title: "Gym", frequency: "3x/week" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z", locked: 1, source: "user", category: "task" });
    sess(db, { title: "Lecture", start: "2026-11-11T15:00:00.000Z", end: "2026-11-11T16:00:00.000Z", category: "fixed" });
    sess(db, { title: "Skipped lecture", start: "2026-11-12T15:00:00.000Z", end: "2026-11-12T16:00:00.000Z", category: "fixed", status: "skipped" });
    sess(db, { goal: gym, title: "Gym planned", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z", category: "routine" });
    const first = await run(db, SUN);
    expect(first.status).toBe("ok");
    expect(first.summary.mode).toBe("weekly");
    const copies = sessions(db).filter((x) => (x.start as string) >= NEXT && ["Shift", "Lecture", "Skipped lecture"].includes(x.title as string));
    expect(copies.map((x) => `${x.title}@${x.start}|${x.locked}|${x.source}`).sort()).toEqual([
      "Lecture@2026-11-18T15:00:00.000Z|0|deterministic",
      "Shift@2026-11-17T17:00:00.000Z|1|user",
    ]);
    const state = lastWeek(db);
    expect(state).toBeTruthy();
    const again = await run(db, new Date(SUN.getTime() + 600_000));
    expect(again.summary.mode).not.toBe("weekly");
    expect(sessions(db).filter((x) => x.title === "Shift" && (x.start as string) >= NEXT)).toHaveLength(1);
    expect(lastWeek(db)).toBe(state);
  });

  it("AC-5.5 missed Sunday: the Monday run builds the current week (future copies only), once", async () => {
    const db = setup();
    const job = goal(db, { kind: "job", title: "Shift", frequency: "weekly" });
    sess(db, { goal: job, title: "Shift Mon", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T18:00:00.000Z" });
    sess(db, { goal: job, title: "Shift Wed", start: "2026-11-11T14:00:00.000Z", end: "2026-11-11T18:00:00.000Z" });
    const r = await run(db, MON);
    expect(r.summary.mode).toBe("weekly");
    const copies = sessions(db).filter((x) => (x.start as string) >= "2026-11-16T05:00:00.000Z" && String(x.title).startsWith("Shift"));
    expect(copies.map((x) => x.title)).toEqual(["Shift Wed"]); // Monday 09:00 ET is already past
    await run(db, new Date(MON.getTime() + 600_000));
    expect(sessions(db).filter((x) => String(x.title).startsWith("Shift") && (x.start as string) >= "2026-11-16T05:00:00.000Z")).toHaveLength(1);
  });

  it("AC-5.5 missed Sunday with nothing to copy still records the week as built", async () => {
    const db = setup();
    await run(db, MON);
    expect(lastWeek(db)).toBeTruthy();
  });

  it("AC-5.5 weekly copy skips a class-like goal session landing in a break (warning); a work block is copied unchanged", async () => {
    const db = setup();
    const hw = goal(db, { kind: "homework", title: "Reading", frequency: "weekly" });
    const job = goal(db, { kind: "job", title: "Shift", frequency: "weekly" });
    sess(db, { goal: hw, title: "Reading block", start: "2026-11-10T20:00:00.000Z", end: "2026-11-10T21:00:00.000Z", category: "fixed" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z" });
    period(db, "break", "2026-11-16", "2026-11-22");
    const r = await run(db, SUN);
    expect(r.summary.warnings.join(" ")).toContain("break");
    expect(copiesOf(db).map((x) => x.title)).toEqual(["Shift"]);
  });

  it("AC-5.5 a throw after the weekly copy does not cause a second copy on the next run", async () => {
    const db = setup();
    const job = goal(db, { kind: "job", title: "Shift", frequency: "weekly" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z" });
    vi.resetModules();
    vi.doMock("@/lib/memory", async (orig) => ({ ...(await orig<object>()), listContextMemories: () => { throw new Error("kaboom"); } }));
    const runFor = (await import("@/lib/scheduler/run")).runForUser;
    const id = await runFor(USER, "manual", { db, now: () => SUN, runSync: noSync });
    vi.doUnmock("@/lib/memory");
    const p = JSON.parse((db.prepare("SELECT summary FROM agent_runs WHERE id=?").get(id) as { summary: string }).summary).planner as { status: string };
    expect(p.status).toBe("error"); // the catch-all reports it without throwing
    expect(lastWeek(db)).toBeTruthy(); // the copy and the week marker were committed together
    expect(copiesOf(db)).toHaveLength(1);
    vi.resetModules();
    const again = (await import("@/lib/scheduler/run")).runForUser;
    await again(USER, "manual", { db, now: () => new Date(SUN.getTime() + 600_000), runSync: noSync });
    expect(copiesOf(db)).toHaveLength(1);
  });
});

describe("Google write", () => {
  const withIntegrations = async (mod: Record<string, unknown>) => {
    vi.resetModules();
    vi.doMock("@/lib/integrations", () => ({ runSync: noSync, ...mod }));
    return (await import("@/lib/scheduler/run")).runForUser;
  };
  const basic = () => {
    const db = setup();
    goal(db);
    return db;
  };
  const warnings = (db: Db) => {
    const r = db.prepare("SELECT status, summary FROM agent_runs").get() as { status: string; summary: string };
    return { status: r.status, warnings: (JSON.parse(r.summary).planner.summary?.warnings ?? []) as string[] };
  };

  it("AC-5.7 writePlannedSessions absent: status ok with a warning", async () => {
    const db = basic();
    const runFor = await withIntegrations({});
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    const w = warnings(db);
    expect(w.status).toBe("ok");
    expect(w.warnings.join(" ")).toContain("writePlannedSessions");
  });

  it("AC-5.7 writePlannedSessions throwing: status ok with a warning, sessions kept", async () => {
    const db = basic();
    // only task/project blocks are pushed (V5), so give the run a task to place
    db.prepare(`INSERT INTO todos(id,user_id,title,source,source_ref,due_at,estimate_min) VALUES('t1',?,'Write report','canvas','cv1','2026-11-16T22:00:00Z',120)`).run(USER.id);
    const fn = vi.fn(async (...args: unknown[]) => {
      void args;
      throw new Error("calendar down");
    });
    const runFor = await withIntegrations({ writePlannedSessions: fn });
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    const w = warnings(db);
    expect(fn).toHaveBeenCalledTimes(1);
    const passed = fn.mock.calls[0][1] as Row[];
    expect(passed.length).toBeGreaterThanOrEqual(1);
    expect(passed.map((x) => Object.keys(x).sort())).toEqual(passed.map(() => ["end", "id", "start", "title"]));
    const ids = new Set(sessions(db).filter((x) => x.status !== "skipped").map((x) => x.id));
    for (const x of passed) expect(ids.has(x.id)).toBe(true);
    expect(w.status).toBe("ok");
    expect(w.warnings.join(" ")).toContain("calendar down");
    expect(sessions(db).length).toBeGreaterThan(0);
  });

  it("AC-5.7 writePlannedSessions returning errors[] becomes summary warnings, status ok", async () => {
    const db = basic();
    const runFor = await withIntegrations({ writePlannedSessions: vi.fn(async () => ({ errors: ["quota exceeded"] })) });
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    const w = warnings(db);
    expect(w.status).toBe("ok");
    expect(w.warnings.join(" ")).toContain("quota exceeded");
  });

  it("AC-5.7 data synced mid-run makes the next run not skipped", async () => {
    const db = basic();
    const runFor = await withIntegrations({
      writePlannedSessions: vi.fn(async () => {
        event(db, { start: "2026-11-14T12:00:00.000Z", end: "2026-11-14T13:00:00.000Z" });
        return { errors: [] };
      }),
    });
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    vi.doUnmock("@/lib/integrations");
    vi.resetModules();
    const second = await run(db, new Date(NOW.getTime() + 60_000));
    expect(second.status).not.toBe("skipped");
  });
});
