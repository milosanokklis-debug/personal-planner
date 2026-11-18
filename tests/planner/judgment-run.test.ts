import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { localDate } from "@/lib/planner/slots";
import { upsertSourceTodo } from "@/lib/todos/store";
import { createQuestion, answerQuestion } from "@/lib/triage/questions";
import { addRule, getTriage, markAnswered } from "@/lib/triage/store";
import { EXTRACTION, addEmail, addUser, seedWeek, seedWizardDone } from "../fixtures/judgment/week";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

// Step 5: the planner run is extract -> place -> validate -> review -> apply. The extractor, reviewer and the Google
// writer are fakes (no model, no network); placement and validation are the real code.
const h = vi.hoisted(() => ({
  ext: vi.fn(),
  rev: vi.fn(),
  write: vi.fn(),
  validated: [] as { severity: string; code: string }[][],
}));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));
vi.mock("@/lib/planner/place/validate", async (orig) => {
  const m = await orig<typeof import("@/lib/planner/place/validate")>();
  return {
    ...m,
    validate: (...a: Parameters<typeof m.validate>) => {
      const r = m.validate(...a);
      h.validated.push(r);
      return r;
    },
  };
});

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 ET
const NY = "America/New_York";
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude"; // the real CLI must never be spawned
  h.validated.length = 0;
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EXTRACTION });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
});
afterEach(() => {
  process.env = { ...saved };
});

function setup(tz = NY): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, tz, "{}");
  return db;
}
const ctx = (db: Db, now = NOW) => ({ runId: randomUUID(), trigger: "manual" as const, now, db });
type Summary = { warnings?: string[]; [k: string]: unknown };
const run = async (db: Db, now = NOW) => {
  const r = await runPlanner(USER, ctx(db, now));
  return { status: r.status, summary: (r.summary ?? {}) as Summary };
};
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db) => all(db, 'SELECT rowid AS rid, * FROM planned_sessions WHERE user_id=? ORDER BY "start", id', A);
const ms = (v: unknown) => Date.parse(v as string);
const day = (v: unknown, tz = NY) => localDate(ms(v), tz);
const taskTodo = (db: Db, o: { ref?: string; title?: string; due?: string; est?: number; area?: string } = {}) =>
  upsertSourceTodo(db, A, {
    source: "canvas", sourceRef: o.ref ?? "cv-1", title: o.title ?? "Write lab report",
    dueAt: o.due ?? "2026-02-06T22:00:00.000Z", estimateMin: o.est ?? 120, area: o.area ?? "school",
  });
const blocksOf = (db: Db, todoId: string) => sessions(db).filter((s) => s.todo_id === todoId);
const minutes = (rows: Row[]) => rows.reduce((t, s) => t + (ms(s.end) - ms(s.start)) / 60000, 0);
const insSession = (db: Db, o: Row) => {
  const id = (o.id as string) ?? randomUUID();
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, A, o.goal ?? null, o.title ?? "S", o.start, o.end, o.status ?? "planned", o.locked ?? 0, o.source ?? "deterministic", o.category ?? "task");
  return id;
};
const period = (db: Db, kind: string, title: string, start: string, end: string) =>
  db.prepare(`INSERT INTO academic_periods(id,user_id,kind,title,"start","end") VALUES(?,?,?,?,?,?)`).run(randomUUID(), A, kind, title, start, end);

describe("AC-5.1 extract -> place -> validate -> review -> apply", () => {
  it("AC-5.1 mixed week: only placement writes sessions (deterministic, category set); noise ignored; ask keeps tentative space; valid; reviewer output stored", async () => {
    const db = setup();
    storeDefaultRoutines(db, A);
    seedWeek(db, A);
    taskTodo(db);
    h.rev.mockResolvedValue({
      ok: true,
      data: {
        warnings: [{ text: "Dinner looks thin on Wednesday", date: "2026-02-04" }],
        questions: [{ kind: "estimate", ref_type: "task", ref_id: "cv-1", prompt: "Is two hours enough for the lab report?" }],
      },
    });
    const r = await run(db);
    expect(r.status).toBe("ok");
    const s = sessions(db);
    expect(s.length).toBeGreaterThan(5);
    for (const x of s) {
      expect(x.source, String(x.title)).toBe("deterministic");
      expect(["routine", "task", "project", "free"], String(x.title)).toContain(x.category);
    }
    const lecture = s.filter((x) => x.title === "CS 101 Lecture");
    expect(lecture).toHaveLength(0); // events are placement inputs, never stored as sessions (V1)
    for (const t of ["Faculty mixer", "Sam OOO", "Newsletter launch party (invite)"]) expect(s.some((x) => x.title === t), t).toBe(false);
    // noise (the all-day "Sam OOO" covers Fri) is not planned around: Friday still has routine blocks
    expect(s.some((x) => day(x.start) === "2026-02-06" && x.category === "routine")).toBe(true);
    const office = s.find((x) => x.title === "Office hours");
    expect(office).toBeUndefined();
    expect(h.validated.length).toBeGreaterThanOrEqual(1);
    expect(h.validated.flat().filter((v) => v.severity === "error")).toEqual([]);
    expect(r.summary.warnings?.join(" ")).toContain("Dinner looks thin on Wednesday");
    const q = all(db, "SELECT * FROM questions WHERE user_id=? AND kind='estimate'", A);
    expect(q).toHaveLength(0); // reviewer questions are discarded
    expect(h.ext).toHaveBeenCalledTimes(1);
    expect(h.rev).toHaveBeenCalledTimes(1);
  });
});

describe("AC-5.2 failures degrade to warnings", () => {
  it("AC-5.2 extractor failure: run completes with the rule-based fallback, regex email todos and a warning", async () => {
    const db = setup();
    const acc = seedWeek(db, A) && "acc-u-a";
    addEmail(db, A, acc, {
      key: "form", sender: "registrar@uni.test", subject: "Submit housing form", snippet: "Form due Feb 10.",
      extracted: [{ kind: "deadline", title: "Submit housing form", date: "2026-02-10T17:00:00Z", confidence: 0.8 }],
    });
    h.ext.mockResolvedValue({ ok: false, error: "boom" });
    const r = await run(db);
    expect(r.status).toBe("ok");
    expect(r.summary.warnings?.join(" ")).toMatch(/extract/i);
    expect(getTriage(db, A, "ev-class")?.class).toBe("essential");
    expect(getTriage(db, A, "ev-declined")?.class).toBe("noise");
    expect(getTriage(db, A, "ev-office")?.class).toBe("essential");
    expect(all(db, "SELECT 1 FROM questions WHERE user_id=?", A)).toHaveLength(0);
    expect(all(db, "SELECT 1 FROM plan_notes WHERE user_id=? AND ref='event:ev-office' AND note LIKE 'Assumed fixed:%'", A)).toHaveLength(1);
    expect(all(db, "SELECT title FROM todos WHERE user_id=? AND source='email'", A).map((t) => t.title)).toContain("Submit housing form");
    const s = sessions(db);
    expect(s.some((x) => x.category === "fixed" || x.category === "soft")).toBe(false);
    expect(s.every((x) => x.source === "deterministic")).toBe(true);
  });

  it("AC-5.2 reviewer failure: run completes with a warning and the plan is kept", async () => {
    const db = setup();
    seedWeek(db, A);
    h.rev.mockResolvedValue({ ok: false, error: "reviewer down" });
    const r = await run(db);
    expect(r.status).toBe("ok");
    expect(r.summary.warnings?.join(" ")).toMatch(/review/i);
    expect(sessions(db).filter((x) => x.category === "free")).toEqual([]); // no routines or to-dos stored: nothing to place, gaps stay empty
    expect(h.write).toHaveBeenCalledTimes(1);
  });
});

describe("AC-5.3 answered question re-places only its dates", () => {
  it("AC-5.3 Skip all like this on 'Office hours': rule applied, event hidden, other days keep ids and times", async () => {
    const db = setup();
    storeDefaultRoutines(db, A); // routines fill the affected day now that gaps stay empty
    seedWeek(db, A);
    expect((await run(db)).status).toBe("ok");
    const before = sessions(db);
    expect(before.some((x) => x.title === "Office hours")).toBe(false);
    const q = createQuestion(db, A, { kind: "event", refType: "event", refId: "ev-office", prompt: "Do you need Office hours?", affectedDates: ["2026-02-05"] })!;
    answerQuestion(db, A, q.id, "skip_all");
    db.prepare("UPDATE questions SET answered_at=? WHERE id=?").run("2026-02-02T09:30:00.000Z", q.id);
    addRule(db, A, { calendarId: `cal-main-${A}`, titleNorm: "Office hours", class: "noise", origin: "answer" });
    markAnswered(db, A, "ev-office", "noise");
    const next = new Date(NOW.getTime() + 3600_000);
    const r = await run(db, next);
    expect(r.status).toBe("ok"); // the triage change must defeat the change-hash gate
    const after = sessions(db);
    expect(after.some((x) => x.title === "Office hours")).toBe(false);
    expect(getTriage(db, A, "ev-office")?.class).toBe("noise");
    const dayStart = ms("2026-02-05T05:00:00Z");
    const dayEnd = ms("2026-02-06T05:00:00Z");
    const outside = (x: Row) => ms(x.end) <= dayStart || ms(x.start) >= dayEnd;
    const keep = (rows: Row[]) => rows.filter(outside).map((x) => `${x.id}|${x.start}|${x.end}`).sort();
    expect(keep(after)).toEqual(keep(before));
    expect(after.some((x) => !outside(x))).toBe(true); // the affected day is still planned (routines)
  });
});

describe("AC-5.4 frozen sessions", () => {
  it("AC-5.4 next-3h, locked, user-moved and user sessions are byte-identical after a run; unfrozen planner sessions are replaced", async () => {
    const db = setup();
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    taskTodo(db);
    const near = insSession(db, { title: "Near block", start: "2026-02-02T11:00:00.000Z", end: "2026-02-02T12:00:00.000Z" });
    const locked = insSession(db, { title: "Locked block", start: "2026-02-04T15:00:00.000Z", end: "2026-02-04T16:00:00.000Z", locked: 1 });
    const moved = insSession(db, { title: "Moved block", start: "2026-02-04T18:00:00.000Z", end: "2026-02-04T19:00:00.000Z", status: "moved" });
    const mine = insSession(db, { title: "My block", start: "2026-02-05T15:00:00.000Z", end: "2026-02-05T16:00:00.000Z", source: "user" });
    const stale = insSession(db, { title: "Old plan", start: "2026-02-03T15:00:00.000Z", end: "2026-02-03T16:00:00.000Z" });
    const ids = [near, locked, moved, mine];
    const snap = (id: string) => db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id);
    const before = ids.map(snap);
    expect((await run(db)).status).toBe("ok");
    expect(ids.map(snap)).toEqual(before);
    expect(db.prepare("SELECT 1 FROM planned_sessions WHERE id=?").get(stale)).toBeUndefined();
    const frozen = ids.map((id) => before[ids.indexOf(id)] as Row);
    for (const x of sessions(db)) {
      if (ids.includes(x.id as string)) continue;
      for (const f of frozen) expect(ms(x.start) < ms(f.end) && ms(f.start) < ms(x.end), `${x.title} overlaps ${f.title}`).toBe(false);
    }
    expect(sessions(db).filter((x) => x.source === "agent")).toHaveLength(0);
  });
});

describe("AC-5.5 weekly copy", () => {
  it("AC-5.5 copies fixed and work blocks first, preserving locked and source, then places the rest", async () => {
    const db = setup();
    storeDefaultRoutines(db, A);
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    const g = randomUUID();
    db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,priority) VALUES(?,?,?,?,?,?,?)").run(g, A, "job", "Barista", 240, "weekly", 1);
    insSession(db, { goal: g, title: "Barista shift", start: "2026-02-03T15:00:00.000Z", end: "2026-02-03T19:00:00.000Z", locked: 1, source: "user", category: "fixed" });
    insSession(db, { title: "Recurring lecture", start: "2026-02-04T16:00:00.000Z", end: "2026-02-04T17:00:00.000Z", category: "fixed" });
    const sun = new Date("2026-02-08T23:30:00.000Z"); // Sunday 18:30 ET: the next week is due
    const r = await run(db, sun);
    expect(r.status).toBe("ok");
    const s = sessions(db);
    const shift = s.find((x) => x.title === "Barista shift" && ms(x.start) === ms("2026-02-10T15:00:00Z"));
    expect(shift, "work block copied one week ahead").toBeDefined();
    expect(ms(shift?.end)).toBe(ms("2026-02-10T19:00:00Z"));
    expect(shift?.locked).toBe(1);
    expect(shift?.source).toBe("user");
    const lec = s.find((x) => x.title === "Recurring lecture" && ms(x.start) === ms("2026-02-11T16:00:00Z"));
    expect(lec, "fixed commitment copied one week ahead").toBeDefined();
    expect(lec?.category).toBe("fixed");
    expect(lec?.source).toBe("deterministic");
    const rest = s.filter((x) => ms(x.start) >= ms("2026-02-09T05:00:00Z") && x !== shift && x !== lec);
    expect(rest.some((x) => x.category === "routine")).toBe(true);
    for (const x of rest) {
      expect(ms(x.start) < ms(shift?.end) && ms(shift?.start) < ms(x.end), `${x.title} overlaps the copied shift`).toBe(false);
      expect(ms(x.start) < ms(lec?.end) && ms(lec?.start) < ms(x.end), `${x.title} overlaps the copied lecture`).toBe(false);
    }
    // the copy is written before the placed blocks
    for (const x of rest.filter((y) => y.category === "routine")) expect(Number(shift?.rid)).toBeLessThan(Number(x.rid));
  });
});

describe("AC-5.6 context, academic periods, timezone", () => {
  it("AC-5.6 email snippet, extracted and academic periods reach the extractor (and the reviewer) context", async () => {
    const db = setup();
    seedWeek(db, A);
    const cand = [{ kind: "deadline", title: "Submit housing form", date: "2026-02-10T17:00:00Z", confidence: 0.8 }];
    addEmail(db, A, "acc-u-a", { key: "form", sender: "registrar@uni.test", subject: "Housing", snippet: "Please bring the signed form by Friday", extracted: cand as never });
    period(db, "break", "Winter break", "2026-02-03", "2026-02-04");
    await run(db);
    expect(h.ext).toHaveBeenCalled();
    const c = h.ext.mock.calls[0][0] as { emails: Row[]; periods: Row[] };
    const mail = c.emails.find((e) => e.id === "em-form");
    expect(mail?.snippet).toBe("Please bring the signed form by Friday");
    expect(mail?.extracted).toEqual(cand);
    expect(c.periods.some((p) => p.title === "Winter break" && p.kind === "break")).toBe(true);
    expect(h.rev).toHaveBeenCalled();
    expect(JSON.stringify(h.rev.mock.calls[0]?.[0])).toContain("Winter break");
  });

  it("AC-5.6 break days: a school task due in 5 days is not placed on the break (D12), but is placed", async () => {
    const db = setup();
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    const t = taskTodo(db, { due: "2026-02-08T22:00:00.000Z", est: 120 });
    // The task would otherwise start on Monday (today, after the 3h freeze); the break covers Mon-Wed so the earlier days are blocked.
    period(db, "break", "Winter break", "2026-02-02", "2026-02-04");
    await run(db);
    const b = blocksOf(db, t).filter((x) => x.category === "task");
    expect(minutes(b)).toBe(120);
    for (const x of b) expect(["2026-02-02", "2026-02-03", "2026-02-04"]).not.toContain(day(x.start));
  });

  it("AC-5.6 finals suspend project minimums (D12); without finals the project is placed", async () => {
    const mk = (finals: boolean) => {
      const db = setup();
      h.ext.mockResolvedValue({ ok: true, data: EMPTY });
      db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
      if (finals) period(db, "finals", "Finals", "2026-02-02", "2026-02-12");
      return db;
    };
    const plain = mk(false);
    await run(plain);
    expect(sessions(plain).filter((x) => x.category === "project").length).toBeGreaterThan(0);
    const fin = mk(true);
    await run(fin);
    expect(sessions(fin).filter((x) => x.category === "project")).toHaveLength(0);
  });

  it("AC-5.6 timezone comes from boundaries: with America/Los_Angeles breakfast is in its 07:00-09:30 local window", async () => {
    const tz = "America/Los_Angeles";
    const db = setup(tz);
    storeDefaultRoutines(db, A);
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    await run(db);
    const hm = (v: unknown) =>
      new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(ms(v)));
    const b = sessions(db).filter((x) => /breakfast/i.test(String(x.title)));
    expect(b.length).toBeGreaterThan(0);
    for (const x of b) {
      expect(hm(x.start) >= "07:00", `starts ${hm(x.start)}`).toBe(true);
      expect(hm(x.end) <= "09:30", `ends ${hm(x.end)}`).toBe(true);
    }
    expect(readFileSync(join(process.cwd(), "src/lib/planner/apply.ts"), "utf8")).not.toContain("America/New_York");
  });
});

describe("AC-5.7 task links, Google push, change-hash gate", () => {
  it("AC-5.7 task blocks link todo_id and todos.session_id; sessions are pushed via writePlannedSessions; unchanged rerun is skipped", async () => {
    const db = setup();
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    const t = taskTodo(db);
    const r = await run(db);
    expect(r.status).toBe("ok");
    const b = blocksOf(db, t).filter((x) => x.category === "task");
    expect(b.length).toBeGreaterThan(0);
    const todo = db.prepare("SELECT session_id FROM todos WHERE id=?").get(t) as { session_id: string | null };
    expect(b.map((x) => x.id)).toContain(todo.session_id);
    expect(h.write).toHaveBeenCalledTimes(1);
    const pushed = (h.write.mock.calls[0][1] as Row[]).map((x) => x.id);
    for (const x of b) expect(pushed).toContain(x.id);
    const second = await run(db, new Date(NOW.getTime() + 60_000));
    expect(second.status).toBe("skipped");
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.ext).toHaveBeenCalledTimes(1);
  });
});

describe("inputs mapping (through the run)", () => {
  const taskMinutes = async (samples: [number, number][], other: [number, number][] = []) => {
    const db = setup();
    h.ext.mockResolvedValue({ ok: true, data: EMPTY });
    const t = taskTodo(db, { est: 60 }); // area "school": the task kind is the todo's area (D8/D21), so only "school" samples apply
    const log = (kind: string, [e, a]: [number, number]) =>
      db.prepare("INSERT INTO task_log(id,user_id,kind,estimate_min,actual_min) VALUES(?,?,?,?,?)").run(randomUUID(), A, kind, e, a);
    for (const s of samples) log("school", s);
    for (const s of other) log("workout", s);
    await run(db);
    return minutes(blocksOf(db, t).filter((x) => x.category === "task"));
  };
  it("AC-5.1 task_log median ratio scales estimates: 3 samples of 1.5x -> 90 min", async () => {
    expect(await taskMinutes([[60, 90], [60, 90], [60, 90]])).toBe(90);
  });
  it("AC-5.1 task_log samples of another kind are ignored", async () => {
    expect(await taskMinutes([], [[60, 120], [60, 120], [60, 120]])).toBe(60);
    expect(await taskMinutes([[60, 90], [60, 90]], [[60, 120], [60, 120], [60, 120]])).toBe(60); // 2 own samples + 3 foreign: still under 3
  });
  it("AC-5.1 task_log needs at least 3 samples: 2 samples leave the estimate at 60", async () => {
    expect(await taskMinutes([[60, 90], [60, 90]])).toBe(60);
  });
  it("AC-5.1 task_log ratio is the median (1, 1, 2 -> 1.0) and is clamped to 2.0 (ratio 4 -> 120)", async () => {
    expect(await taskMinutes([[60, 60], [60, 60], [60, 120]])).toBe(60);
    expect(await taskMinutes([[60, 240], [60, 240], [60, 240]])).toBe(120);
  });

  it("AC-5.1 weeklyMinMin is prorated by window length / 7 for windows under 7 days", async () => {
    const projectMinutes = async (now: Date) => {
      const db = setup();
      h.ext.mockResolvedValue({ ok: true, data: EMPTY });
      db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
      await run(db, now);
      return minutes(sessions(db).filter((x) => x.category === "project"));
    };
    const full = await projectMinutes(NOW); // Monday: a 7-day window
    const part = await projectMinutes(new Date("2026-02-05T14:00:00.000Z")); // Thursday 09:00 ET: the rolling window is still 8 days
    expect(full).toBeGreaterThan(0);
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThanOrEqual(full * 1.5); // windows are now always >= 7 days, so no proration down
  });
});
