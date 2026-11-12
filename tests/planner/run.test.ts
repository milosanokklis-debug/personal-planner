import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";

// Step 4: runPlanner end to end through runForUser, with the fake claude CLI (never the real one).
// Ref convention (context.ts): goals, sessions, events and emails are numbered 1..n per kind; with a
// single row of a kind its ref is 1 (source_ref ids are the same numbers as strings).

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
type Summary = {
  mode: string; agent: string; added: number; moved: number; dropped: { reason: string }[]; warnings: string[];
  error?: string;
};
const A = "u-a";
const B = "u-b";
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
});
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
  vi.doUnmock("@/lib/integrations");
});

const agent = (plan: unknown) => {
  const name = `plan-${randomUUID()}.json`;
  writeFileSync(join(dir, name), typeof plan === "string" ? plan : JSON.stringify(plan));
  process.env.FAKE_CLAUDE_FIXTURE = name;
};
const plan = (p: { add?: unknown[]; move?: unknown[]; drop?: unknown[]; memories?: unknown[] }) => ({
  sessions: { add: p.add ?? [], move: p.move ?? [], drop: p.drop ?? [] },
  memories: p.memories ?? [],
  notes: "",
});

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  for (const id of [A, B]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run(id, `g-${id}`, `${id}@x.test`, id, "p");
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), id, "America/New_York", "{}");
  }
  return db;
};
const goal = (db: Db, o: Row = {}) => {
  const id = (o.id as string) ?? randomUUID();
  db.prepare(
    "INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,preferred_times,priority) VALUES(?,?,?,?,?,?,?,?)",
  ).run(id, o.user ?? A, o.kind ?? "homework", o.title ?? "Study", o.duration ?? 90, o.frequency === undefined ? "weekly" : o.frequency, o.pref ?? null, 1);
  return id;
};
const sess = (db: Db, o: Row) => {
  const id = (o.id as string) ?? randomUUID();
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(id, o.user ?? A, o.goal ?? null, o.title ?? "S", o.start, o.end, o.status ?? "planned", o.locked ?? 0, o.source ?? "agent");
  return id;
};
const event = (db: Db, o: Row = {}) => {
  const id = randomUUID();
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?)`).run(
    id, o.user ?? A, "google", (o.ext as string) ?? id, o.title ?? "Lecture", o.start ?? "2026-11-13T12:00:00.000Z",
    o.end ?? "2026-11-13T13:00:00.000Z", o.raw === undefined ? null : JSON.stringify(o.raw),
  );
  return id;
};
const email = (db: Db, account: string, messageId: string) => {
  const acc = randomUUID();
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(acc, A, "google", "ext", account);
  db.prepare("INSERT INTO email_items(id,user_id,linked_account_id,message_id,subject,received_at) VALUES(?,?,?,?,?,?)").run(
    randomUUID(), A, acc, messageId, "Re: thing", "2026-11-11T12:00:00.000Z",
  );
};

const noSync = async () => ({ status: "skipped" as const });
const run = async (db: Db, now = NOW) => {
  const id = await runForUser(USER, "manual", { db, now: () => now, runSync: noSync });
  const r = db.prepare("SELECT * FROM agent_runs WHERE id=?").get(id) as { status: string; summary: string; error: string | null };
  const s = JSON.parse(r.summary) as { planner: { status: string; summary?: Summary } };
  return { run: r, status: s.planner.status, summary: s.planner.summary ?? ({} as Summary) };
};
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db, user = A) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start"', user);
const spawned = () => existsSync(argsFile);

describe("planner run", () => {
  it("AC-4.1 fixture data + fake CLI: sessions, agent todos, memory proposals, agent_runs ok", async () => {
    const db = setup();
    goal(db);
    event(db, { raw: { htmlLink: "https://cal.example/e1" } });
    agent(plan({
      add: [{
        goal_id: 1, title: "Study algorithms", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:30:00.000Z",
        todos: [{ title: "Read chapter 4", priority: 2, explainer: "Chapter 4 is on the midterm." }],
      }],
      memories: [{ kind: "preference", content: "Prefers studying in the afternoon." }],
    }));
    const r = await run(db);
    expect(r.run.status).toBe("ok");
    expect(r.status).toBe("ok");
    expect(r.summary).toMatchObject({ mode: "patch", agent: "ok" });
    expect(r.summary.added).toBeGreaterThanOrEqual(1);
    const s = sessions(db).filter((x) => x.source === "agent");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ title: "Study algorithms", start: "2026-11-13T15:00:00.000Z", status: "planned" });
    const t = all(db, "SELECT * FROM todos WHERE user_id=?", A);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ title: "Read chapter 4", priority: 2, session_id: s[0].id, explainer: "Chapter 4 is on the midterm." });
    const m = all(db, "SELECT * FROM memories WHERE user_id=?", A);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ source: "agent", status: "proposed", kind: "preference" });
  });

  it("AC-4.2 unchanged data: second run skipped and CLI not spawned; a new event runs it again", async () => {
    const db = setup();
    goal(db);
    agent(plan({ add: [{ goal_id: 1, title: "Study", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", todos: [] }] }));
    expect((await run(db)).status).toBe("ok");
    expect(spawned()).toBe(true);
    rmSync(argsFile);
    const second = await run(db, new Date(NOW.getTime() + 60_000));
    expect(second.status).toBe("skipped");
    expect(spawned()).toBe(false);
    event(db, { start: "2026-11-14T12:00:00.000Z", end: "2026-11-14T13:00:00.000Z" });
    const third = await run(db, new Date(NOW.getTime() + 120_000));
    expect(third.status).toBe("ok");
    expect(spawned()).toBe(true);
  });

  const unsafe: [string, Row][] = [
    ["locked", { locked: 1 }],
    ["user-source", { source: "user" }],
    ["done", { status: "done" }],
    ["past", { start: "2026-11-11T14:00:00.000Z", end: "2026-11-11T15:00:00.000Z" }],
  ];
  for (const [name, over] of unsafe) {
    for (const op of ["move", "drop"] as const) {
      it(`AC-4.3 ${op} of a ${name} session is dropped and the row is byte-identical`, async () => {
        const db = setup();
        const g = goal(db);
        const id = sess(db, { goal: g, start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z", ...over });
        const before = db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id);
        agent(plan(op === "move"
          ? { move: [{ session_id: 1, start: "2026-11-14T14:00:00.000Z", end: "2026-11-14T15:00:00.000Z" }] }
          : { drop: [{ session_id: 1 }] }));
        const r = await run(db);
        expect(r.status).toBe("ok");
        expect(r.summary.dropped).toHaveLength(1);
        expect(typeof r.summary.dropped[0].reason).toBe("string");
        expect(db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id)).toEqual(before);
      });
    }
  }

  it("AC-4.3 a valid move and drop of unlocked future agent and deterministic sessions are applied", async () => {
    const db = setup();
    const g = goal(db);
    const m = sess(db, { goal: g, source: "agent", start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" });
    const d = sess(db, { goal: g, source: "deterministic", start: "2026-11-14T14:00:00.000Z", end: "2026-11-14T15:00:00.000Z" });
    agent(plan({
      move: [{ session_id: 1, start: "2026-11-13T16:00:00.000Z", end: "2026-11-13T17:00:00.000Z" }],
      drop: [{ session_id: 2 }],
    }));
    const r = await run(db);
    expect(r.summary.dropped).toHaveLength(0);
    expect(r.summary.moved).toBe(1);
    expect(db.prepare("SELECT start,\"end\" AS e FROM planned_sessions WHERE id=?").get(m)).toEqual({
      start: "2026-11-13T16:00:00.000Z", e: "2026-11-13T17:00:00.000Z",
    });
    const gone = db.prepare("SELECT status FROM planned_sessions WHERE id=?").get(d) as { status: string } | undefined;
    expect(gone === undefined || gone.status === "skipped").toBe(true);
  });

  it("AC-4.3 add or move overlapping an event is dropped; the movable row is unchanged", async () => {
    const db = setup();
    const g = goal(db);
    event(db, { start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" });
    const id = sess(db, { goal: g, start: "2026-11-14T14:00:00.000Z", end: "2026-11-14T15:00:00.000Z" });
    const before = db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id);
    agent(plan({
      add: [{ goal_id: 1, title: "Clash", start: "2026-11-13T14:30:00.000Z", end: "2026-11-13T15:30:00.000Z", todos: [] }],
      move: [{ session_id: 1, start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" }],
    }));
    const r = await run(db);
    expect(r.summary.dropped).toHaveLength(2);
    expect(db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id)).toEqual(before);
    expect(sessions(db).some((x) => x.title === "Clash")).toBe(false);
  });

  it("AC-4.3 refs to another user's goal or session are dropped and their rows are byte-identical", async () => {
    const db = setup();
    goal(db);
    const gb = goal(db, { user: B, title: "B goal" });
    sess(db, { goal: undefined, start: "2026-11-15T14:00:00.000Z", end: "2026-11-15T15:00:00.000Z" });
    sess(db, { user: B, goal: gb, start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" });
    sess(db, { user: B, goal: gb, start: "2026-11-13T18:00:00.000Z", end: "2026-11-13T19:00:00.000Z" });
    const before = sessions(db, B);
    agent(plan({
      add: [{ goal_id: 2, title: "Steal", start: "2026-11-14T14:00:00.000Z", end: "2026-11-14T15:00:00.000Z", todos: [] }],
      move: [{ session_id: 2, start: "2026-11-14T16:00:00.000Z", end: "2026-11-14T17:00:00.000Z" }],
      drop: [{ session_id: 3 }],
    }));
    const r = await run(db);
    expect(r.summary.dropped).toHaveLength(3);
    expect(sessions(db, B)).toEqual(before);
    expect(sessions(db).some((x) => x.title === "Steal")).toBe(false);
  });

  const fallbackSetup = () => {
    const db = setup();
    goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "3x/week", pref: "mornings" });
    return db;
  };
  it("AC-4.4 invalid agent output: deterministic plan saved, agent fallback, status ok", async () => {
    const db = fallbackSetup();
    agent("this is not json {");
    const r = await run(db);
    expect(r.run.status).toBe("ok");
    expect(r.summary.agent).toBe("fallback");
    expect(sessions(db).filter((x) => x.source === "deterministic").length).toBeGreaterThanOrEqual(1);
    expect(sessions(db).filter((x) => x.source === "agent")).toHaveLength(0);
  });
  it("AC-4.4 missing CLI: deterministic plan saved, agent fallback, status ok", async () => {
    const db = fallbackSetup();
    process.env.PLANNER_CLAUDE_BIN = join(dir, "does-not-exist");
    const r = await run(db);
    expect(r.run.status).toBe("ok");
    expect(r.summary.agent).toBe("fallback");
    expect(sessions(db).filter((x) => x.source === "deterministic").length).toBeGreaterThanOrEqual(1);
    expect(sessions(db).filter((x) => x.source === "agent")).toHaveLength(0);
  });

  it("AC-4.5 Sunday 17:59 ET does not build next week", async () => {
    const db = setup();
    const gym = goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "3x/week" });
    sess(db, { goal: gym, title: "Gym planned", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" });
    agent(plan({}));
    const r = await run(db, new Date("2026-11-15T22:59:00.000Z")); // 17:59 ET
    expect(r.summary.mode).not.toBe("weekly");
    expect(sessions(db).filter((x) => (x.start as string) >= "2026-11-16T05:00:00.000Z")).toHaveLength(0);
  });

  it("AC-4.5 Sunday 18:00 ET builds next week from last week's recurring sessions, once only", async () => {
    const db = setup();
    const gym = goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "3x/week" });
    const job = goal(db, { kind: "job", title: "Shift", duration: 240, frequency: "weekly" });
    const once = goal(db, { kind: "homework", title: "Essay", duration: 60, frequency: null });
    const mk = (g: string, title: string, start: string, end: string, status = "planned") =>
      sess(db, { goal: g, title, start, end, status });
    mk(gym, "Gym planned", "2026-11-09T14:00:00.000Z", "2026-11-09T15:00:00.000Z");
    mk(gym, "Gym moved", "2026-11-11T22:00:00.000Z", "2026-11-11T23:00:00.000Z", "moved");
    mk(gym, "Gym skipped", "2026-11-12T14:00:00.000Z", "2026-11-12T15:00:00.000Z", "skipped");
    mk(job, "Shift", "2026-11-10T17:00:00.000Z", "2026-11-10T21:00:00.000Z");
    mk(once, "Essay draft", "2026-11-13T14:00:00.000Z", "2026-11-13T15:00:00.000Z");
    // The agent tries to move every session ref (1..8, covering the copies wherever they sort); the copied
    // work block is an anchor and must stay put, so at least that move is dropped.
    agent(plan({
      move: Array.from({ length: 8 }, (_, i) => ({
        session_id: i + 1, start: `2026-11-2${i}T16:00:00.000Z`, end: `2026-11-2${i}T17:00:00.000Z`,
      })),
    }));
    const sunday = new Date("2026-11-15T23:00:00.000Z"); // 18:00 ET
    const first = await run(db, sunday);
    const copies = sessions(db).filter((x) => (x.start as string) >= "2026-11-16T05:00:00.000Z");
    for (const c of copies) expect(c).toMatchObject({ status: "planned", locked: 0 });
    for (const c of copies) expect(["deterministic", "agent"]).toContain(c.source);
    expect(first.status).toBe("ok");
    expect(first.summary.mode).toBe("weekly");
    expect(first.summary.dropped.length).toBeGreaterThanOrEqual(1);
    const next = () =>
      sessions(db).filter((x) => (x.start as string) >= "2026-11-16T05:00:00.000Z").map((x) => `${x.title}@${x.start}`);
    expect(next().sort()).toEqual([
      "Gym moved@2026-11-18T22:00:00.000Z",
      "Gym planned@2026-11-16T14:00:00.000Z",
      "Shift@2026-11-17T17:00:00.000Z",
    ]);
    const state = db.prepare("SELECT last_weekly_week FROM planner_state WHERE user_id=?").get(A) as { last_weekly_week: string };
    // The spec does not define the week key format: only require a non-empty string that stays stable.
    expect(typeof state.last_weekly_week).toBe("string");
    expect(state.last_weekly_week.length).toBeGreaterThan(0);
    const again = await run(db, new Date(sunday.getTime() + 600_000));
    expect(again.summary.mode).not.toBe("weekly");
    expect(next()).toHaveLength(3);
    const state2 = db.prepare("SELECT last_weekly_week FROM planner_state WHERE user_id=?").get(A) as { last_weekly_week: string };
    expect(state2.last_weekly_week).toBe(state.last_weekly_week);
  });

  it("AC-4.6 todo links come from sync data; agent URLs are ignored; missing explainers get the template", async () => {
    const db = setup();
    goal(db);
    event(db, { raw: { htmlLink: "https://cal.example/e1" } });
    email(db, "me@gmail.test", "msg123");
    agent(plan({
      add: [{
        goal_id: 1, title: "Work", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z",
        todos: [
          { title: "From event", priority: 1, source_ref: { type: "event", id: "1" }, link_url: "https://evil.example/x" },
          { title: "From email", priority: 2, source_ref: { type: "email", id: "1" }, explainer: "Because." },
          { title: "Agent url", priority: 0, link_url: "https://evil.example/y" },
        ],
      }],
    }));
    await run(db);
    const t = Object.fromEntries(all(db, "SELECT * FROM todos WHERE user_id=?", A).map((x) => [x.title as string, x]));
    expect(t["From event"].link_url).toBe("https://cal.example/e1");
    expect(t["From email"].link_url).toBe("https://mail.google.com/mail/?authuser=me%40gmail.test#all/msg123");
    expect(t["Agent url"].link_url).toBeNull();
    expect(t["From email"].explainer).toBe("Because.");
    const ex = t["From event"].explainer as string;
    expect(ex.startsWith("From event: work on this now because ")).toBe(true);
    expect(ex.endsWith(".")).toBe(true);
    expect(ex.length).toBeLessThanOrEqual(500);
  });

  it("AC-4.6 event html_url is used; non-http(s) links are dropped", async () => {
    const db = setup();
    goal(db);
    event(db, { raw: { html_url: "https://canvas.example/a/1" } });
    const withTodo = () =>
      agent(plan({
        add: [{
          goal_id: 1, title: "Work", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z",
          todos: [{ title: "Canvas item", priority: 1, source_ref: { type: "event", id: "1" } }],
        }],
      }));
    withTodo();
    await run(db);
    expect(all(db, "SELECT link_url FROM todos WHERE user_id=?", A)[0].link_url).toBe("https://canvas.example/a/1");

    const db2 = setup();
    goal(db2);
    event(db2, { raw: { htmlLink: "javascript:alert(1)" } });
    withTodo();
    await run(db2);
    const rows = all(db2, "SELECT link_url FROM todos WHERE user_id=?", A);
    expect(rows.length).toBe(1);
    expect(rows[0].link_url).toBeNull();
  });

  const withIntegrations = async (mod: Record<string, unknown>) => {
    vi.resetModules();
    vi.doMock("@/lib/integrations", () => ({ runSync: noSync, ...mod }));
    return (await import("@/lib/scheduler/run")).runForUser;
  };
  const basic = () => {
    const db = setup();
    goal(db);
    agent(plan({ add: [{ goal_id: 1, title: "Study", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", todos: [] }] }));
    return db;
  };
  const warnings = (db: Db) => {
    const r = db.prepare("SELECT status, summary FROM agent_runs").get() as { status: string; summary: string };
    return { status: r.status, warnings: (JSON.parse(r.summary).planner.summary?.warnings ?? []) as string[] };
  };

  it("AC-4.7 writePlannedSessions absent: status ok with a warning", async () => {
    const db = basic();
    const runFor = await withIntegrations({});
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    const w = warnings(db);
    expect(w.status).toBe("ok");
    expect(w.warnings.join(" ")).toContain("writePlannedSessions");
  });

  it("AC-4.7 writePlannedSessions throwing: status ok with a warning, sessions kept", async () => {
    const db = basic();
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
    expect(sessions(db).filter((x) => x.source === "agent")).toHaveLength(1);
  });

  // ---- weekly rebuild defects (AC-4.3 / AC-4.5 / AC-4.7) ----
  const SUN = new Date("2026-11-15T23:00:00.000Z"); // Sunday 18:00 ET
  const MON = new Date("2026-11-16T15:00:00.000Z"); // Monday 10:00 ET, Sunday run missed
  const NEXT = "2026-11-16T05:00:00.000Z"; // next week's Monday 00:00 ET
  const copiesOf = (db: Db, from = NEXT) => sessions(db).filter((x) => (x.start as string) >= from);
  const period = (db: Db, kind: string, start: string, end: string) => {
    db.exec(`CREATE TABLE IF NOT EXISTS academic_periods(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT, "start" TEXT NOT NULL, "end" TEXT NOT NULL)`);
    db.prepare(`INSERT INTO academic_periods(id,user_id,kind,title,"start","end") VALUES(?,?,?,?,?,?)`).run(randomUUID(), A, kind, kind, start, end);
  };
  const lastWeek = (db: Db) =>
    (db.prepare("SELECT last_weekly_week FROM planner_state WHERE user_id=?").get(A) as { last_weekly_week: string | null } | undefined)?.last_weekly_week;

  it("AC-4.5 missed Sunday: Monday run builds the current week (future sessions only), once", async () => {
    const db = setup();
    const gym = goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "3x/week" });
    sess(db, { goal: gym, title: "Gym mon", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" }); // shifts to Mon 14:00Z, before now
    sess(db, { goal: gym, title: "Gym wed", start: "2026-11-11T22:00:00.000Z", end: "2026-11-11T23:00:00.000Z" });
    agent(plan({}));
    const first = await run(db, MON);
    expect(first.summary.mode).toBe("weekly");
    const next = () => copiesOf(db).map((x) => `${x.title}@${x.start}`);
    expect(next()).toEqual(["Gym wed@2026-11-18T22:00:00.000Z"]);
    expect(lastWeek(db)).toBeTruthy();
    await run(db, new Date(MON.getTime() + 600_000));
    expect(next()).toEqual(["Gym wed@2026-11-18T22:00:00.000Z"]);
  });

  it("AC-4.5 missed Sunday with nothing to copy still records the week as built", async () => {
    const db = setup();
    goal(db);
    agent(plan({}));
    const r = await run(db, MON);
    expect(r.summary.mode).toBe("weekly");
    expect(lastWeek(db)).toBeTruthy();
    expect(copiesOf(db)).toHaveLength(0);
  });

  it("AC-4.5 weekly copy skips homework landing in a break (warning); work anchor carries over unchanged", async () => {
    const db = setup();
    period(db, "break", "2026-11-17", "2026-11-18");
    const hw = goal(db, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    const job = goal(db, { kind: "job", title: "Shift", duration: 240, frequency: "weekly" });
    sess(db, { goal: hw, title: "HW mon", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" });
    sess(db, { goal: hw, title: "HW tue", start: "2026-11-10T14:00:00.000Z", end: "2026-11-10T15:00:00.000Z" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z" });
    agent(plan({}));
    const r = await run(db, SUN);
    expect(r.summary.mode).toBe("weekly");
    expect(copiesOf(db).map((x) => `${x.title}@${x.start}`).sort()).toEqual([
      "HW mon@2026-11-16T14:00:00.000Z",
      "Shift@2026-11-17T17:00:00.000Z",
    ]);
    expect(copiesOf(db).find((x) => x.title === "Shift")).toMatchObject({ end: "2026-11-17T21:00:00.000Z" });
    expect(r.summary.warnings.join(" ")).toMatch(/break|holiday/i);
  });

  it("AC-4.5 weekly copy: conflict moves to a free slot, no free time warns", async () => {
    const db = setup();
    const hw = goal(db, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    sess(db, { goal: hw, title: "HW", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" });
    event(db, { start: "2026-11-16T14:00:00.000Z", end: "2026-11-16T15:00:00.000Z" });
    agent(plan({}));
    const r = await run(db, SUN);
    const c = copiesOf(db);
    expect(c).toHaveLength(1);
    expect(c[0].start).not.toBe("2026-11-16T14:00:00.000Z");
    const overlaps = Date.parse(c[0].start as string) < Date.parse("2026-11-16T15:00:00.000Z") && Date.parse(c[0].end as string) > Date.parse("2026-11-16T14:00:00.000Z");
    expect(overlaps).toBe(false);
    expect(r.summary.warnings.join(" ")).not.toMatch(/no free time/);

    const db2 = setup();
    const hw2 = goal(db2, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    sess(db2, { goal: hw2, title: "HW", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" });
    event(db2, { start: "2026-11-16T05:00:00.000Z", end: "2026-11-23T05:00:00.000Z" });
    agent(plan({}));
    const r2 = await run(db2, SUN);
    expect(copiesOf(db2)).toHaveLength(0);
    expect(r2.summary.warnings.join(" ")).toMatch(/no free time/);
  });

  it("AC-4.5 weekly copy: an existing same-title session at another time does not suppress the copy", async () => {
    const db = setup();
    const gym = goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "weekly" });
    sess(db, { goal: gym, title: "Gym", start: "2026-11-11T22:00:00.000Z", end: "2026-11-11T23:00:00.000Z" });
    sess(db, { goal: gym, title: "Gym", start: "2026-11-19T14:00:00.000Z", end: "2026-11-19T15:00:00.000Z" }); // same title, other time
    agent(plan({}));
    await run(db, MON);
    expect(copiesOf(db).map((x) => x.start)).toContain("2026-11-18T22:00:00.000Z");
  });

  it("AC-4.5 missed Sunday: a conflict-moved copy never lands before now", async () => {
    const db = setup();
    const hw = goal(db, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    sess(db, { goal: hw, title: "HW", start: "2026-11-09T16:00:00.000Z", end: "2026-11-09T17:00:00.000Z" }); // copies to Mon 16-17Z, after now
    event(db, { start: "2026-11-16T16:00:00.000Z", end: "2026-11-16T17:00:00.000Z" });
    agent(plan({}));
    const r = await run(db, MON);
    expect(r.summary.mode).toBe("weekly");
    expect(copiesOf(db).length).toBeGreaterThan(0);
    for (const c of copiesOf(db)) {
      expect(Date.parse(c.start as string)).toBeGreaterThanOrEqual(MON.getTime());
    }
  });

  it("AC-4.5 weekly copy clash: moved homework copy never lands inside a break and starts after now", async () => {
    const db = setup();
    period(db, "break", "2026-11-16", "2026-11-17");
    const hw = goal(db, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    sess(db, { goal: hw, title: "HW wed", start: "2026-11-11T14:00:00.000Z", end: "2026-11-11T15:00:00.000Z" });
    event(db, { start: "2026-11-18T14:00:00.000Z", end: "2026-11-18T15:00:00.000Z" });
    agent(plan({}));
    await run(db, SUN);
    const c = copiesOf(db);
    expect(c).toHaveLength(1);
    const s = Date.parse(c[0].start as string);
    expect(s).toBeGreaterThan(SUN.getTime());
    expect(s).toBeGreaterThanOrEqual(Date.parse("2026-11-18T05:00:00.000Z")); // after the Mon-Tue break
    expect(c[0].start).not.toBe("2026-11-18T14:00:00.000Z");
  });

  it("AC-4.5 weekly copy clash: every free slot inside a break drops the copy with a warning", async () => {
    const db = setup();
    period(db, "break", "2026-11-16", "2026-11-17");
    period(db, "break", "2026-11-19", "2026-11-22");
    const hw = goal(db, { kind: "homework", title: "HW", duration: 60, frequency: "weekly" });
    sess(db, { goal: hw, title: "HW wed", start: "2026-11-11T14:00:00.000Z", end: "2026-11-11T15:00:00.000Z" });
    event(db, { start: "2026-11-18T05:00:00.000Z", end: "2026-11-19T05:00:00.000Z" });
    agent(plan({}));
    const r = await run(db, SUN);
    expect(copiesOf(db)).toHaveLength(0);
    expect(r.summary.warnings.length).toBeGreaterThan(0);
  });

  it("AC-4.3 anchor work block start/end unchanged in the DB after the agent tries to move it", async () => {
    const db = setup();
    const job = goal(db, { kind: "job", title: "Shift", duration: 240, frequency: "weekly" });
    sess(db, { goal: job, title: "Shift", start: "2026-11-10T17:00:00.000Z", end: "2026-11-10T21:00:00.000Z" });
    agent(plan({
      move: [1, 2].map((n) => ({ session_id: n, start: "2026-11-18T16:00:00.000Z", end: "2026-11-18T17:00:00.000Z" })),
    }));
    const r = await run(db, SUN);
    expect(r.summary.dropped.length).toBeGreaterThanOrEqual(1);
    const c = copiesOf(db);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ start: "2026-11-17T17:00:00.000Z", end: "2026-11-17T21:00:00.000Z" });
  });

  const withMemory = async (fn: () => never) => {
    vi.resetModules();
    vi.doMock("@/lib/memory", async (orig) => ({ ...(await orig<Record<string, unknown>>()), proposeMemories: fn }));
    return (await import("@/lib/scheduler/run")).runForUser;
  };
  const afterMemory = () => vi.doUnmock("@/lib/memory");
  const mkGymWeek = () => {
    const db = setup();
    const gym = goal(db, { kind: "gym", title: "Gym", duration: 60, frequency: "3x/week" });
    sess(db, { goal: gym, title: "Gym", start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" });
    return db;
  };

  it("AC-4.5 a throw after the weekly build does not cause a second copy on the next run", async () => {
    const db = mkGymWeek();
    // The agent moves the copy (ref 2), so a start-time duplicate check alone cannot see it; then memories throw.
    agent(plan({
      move: [{ session_id: 2, start: "2026-11-16T16:00:00.000Z", end: "2026-11-16T17:00:00.000Z" }],
      memories: [{ kind: "preference", content: "Likes mornings." }],
    }));
    try {
      const runFor = await withMemory(() => { throw new Error("boom"); });
      await runFor(USER, "manual", { db, now: () => SUN, runSync: noSync });
    } finally {
      afterMemory();
    }
    expect(copiesOf(db)).toHaveLength(1);
    agent(plan({}));
    vi.resetModules();
    await run(db, new Date(SUN.getTime() + 600_000));
    expect(copiesOf(db)).toHaveLength(1);
  });

  it("AC-4.5 weekly inserts and last_weekly_week are committed together even when a later step throws", async () => {
    const db = mkGymWeek();
    agent(plan({ memories: [{ kind: "preference", content: "Likes mornings." }] }));
    try {
      const runFor = await withMemory(() => { throw new Error("boom"); });
      await runFor(USER, "manual", { db, now: () => SUN, runSync: noSync });
    } finally {
      afterMemory();
    }
    expect(copiesOf(db)).toHaveLength(1);
    expect(lastWeek(db)).toBeTruthy();
  });

  it("AC-4.3 agent add and move inside a break are rejected", async () => {
    const db = setup();
    period(db, "break", "2026-11-13", "2026-11-14");
    const hw = goal(db, { kind: "homework", title: "HW" });
    const id = sess(db, { goal: hw, start: "2026-11-16T14:00:00.000Z", end: "2026-11-16T15:00:00.000Z" });
    const before = db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id);
    agent(plan({
      add: [{ goal_id: 1, title: "In break", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", todos: [] }],
      move: [{ session_id: 1, start: "2026-11-14T15:00:00.000Z", end: "2026-11-14T16:00:00.000Z" }],
    }));
    const r = await run(db);
    expect(r.summary.dropped).toHaveLength(2);
    expect(sessions(db).some((x) => x.title === "In break")).toBe(false);
    expect(db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id)).toEqual(before);
  });

  it("AC-4.7 writePlannedSessions returning errors[] becomes summary warnings, status ok", async () => {
    const db = basic();
    const runFor = await withIntegrations({ writePlannedSessions: vi.fn(async () => ({ errors: ["quota exceeded"] })) });
    await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    const w = warnings(db);
    expect(w.status).toBe("ok");
    expect(w.warnings.join(" ")).toContain("quota exceeded");
  });

  it("AC-4.7 runPlanner catch-all: an unexpected throw gives status error without throwing", async () => {
    const db = setup();
    goal(db);
    agent(plan({ memories: [{ kind: "preference", content: "x" }] }));
    let id = "";
    try {
      const runFor = await withMemory(() => { throw new Error("kaboom"); });
      id = await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
    } finally {
      afterMemory();
    }
    const r = db.prepare("SELECT summary FROM agent_runs WHERE id=?").get(id) as { summary: string };
    const p = JSON.parse(r.summary).planner as { status: string; summary: { error: string } };
    expect(p.status).toBe("error");
    expect(p.summary.error).toContain("kaboom");
  });

  // User edits made while the agent runs (after runClaude returns, before applyPlan).
  const withDuringRun = async (mutate: () => void) => {
    vi.resetModules();
    vi.doMock("@/lib/agent/cli", async (orig) => {
      const mod = await orig<{ runClaude: (...a: unknown[]) => Promise<unknown> }>();
      return { ...mod, runClaude: async (...a: unknown[]) => { const r = await mod.runClaude(...a); mutate(); return r; } };
    });
    return (await import("@/lib/scheduler/run")).runForUser;
  };
  const runDuring = async (db: Db, mutate: () => void) => {
    const runFor = await withDuringRun(mutate);
    try {
      const id = await runFor(USER, "manual", { db, now: () => NOW, runSync: noSync });
      const r = db.prepare("SELECT summary FROM agent_runs WHERE id=?").get(id) as { summary: string };
      return (JSON.parse(r.summary) as { planner: { summary?: Summary } }).planner.summary ?? ({} as Summary);
    } finally {
      vi.doUnmock("@/lib/agent/cli");
    }
  };
  const overlaps = (a: Row, b: Row) => (a.start as string) < (b.end as string) && (b.start as string) < (a.end as string);

  it("AC-4.3 during-run: drop/move of sessions the user locked or completed mid-run are skipped", async () => {
    const db = setup();
    const hw = goal(db);
    const s1 = sess(db, { goal: hw, title: "One", start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" });
    const s2 = sess(db, { goal: hw, title: "Two", start: "2026-11-14T14:00:00.000Z", end: "2026-11-14T15:00:00.000Z" });
    agent(plan({
      drop: [{ session_id: 1 }],
      move: [{ session_id: 2, start: "2026-11-15T14:00:00.000Z", end: "2026-11-15T15:00:00.000Z" }],
    }));
    const snap = (id: string) => db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(id);
    const before = { s1: snap(s1), s2: snap(s2) };
    const summary = await runDuring(db, () => {
      db.prepare("UPDATE planned_sessions SET locked=1 WHERE id=?").run(s1);
      db.prepare("UPDATE planned_sessions SET status='done' WHERE id=?").run(s2);
    });
        const changed = { s1: { ...(before.s1 as Row), locked: 1 }, s2: { ...(before.s2 as Row), status: "done" } };
    expect(snap(s1) ?? null).toEqual(changed.s1);
    expect(snap(s2) ?? null).toEqual(changed.s2);
    expect(summary.dropped).toHaveLength(2);
    expect(summary.dropped.map((d) => d.reason)).toEqual(["session is locked", "session is done"]);
  });

  it("AC-4.3 during-run: a planner-owned session edited mid-run is not dropped or moved; the op is reported changed during run", async () => {
    for (const op of ["drop", "move"] as const) {
      const db = setup();
      const hw = goal(db);
      const s1 = sess(db, { goal: hw, title: "One", start: "2026-11-13T14:00:00.000Z", end: "2026-11-13T15:00:00.000Z" });
      agent(plan(op === "drop"
        ? { drop: [{ session_id: 1 }] }
        : { move: [{ session_id: 1, start: "2026-11-15T14:00:00.000Z", end: "2026-11-15T15:00:00.000Z" }] }));
      const snap = () => db.prepare("SELECT * FROM planned_sessions WHERE id=?").get(s1);
      const summary = await runDuring(db, () => {
        db.prepare(`UPDATE planned_sessions SET "start"=?, "end"=?, updated_at=? WHERE id=?`).run(
          "2026-11-14T16:00:00.000Z", "2026-11-14T17:00:00.000Z", "2099-01-01T00:00:00.000Z", s1,
        );
      });
      const edited = snap() as Row;
      expect(edited).toBeTruthy();
      expect(edited.start).toBe("2026-11-14T16:00:00.000Z");
      expect(edited.updated_at).toBe("2099-01-01T00:00:00.000Z");
      expect(summary.dropped).toHaveLength(1);
      expect(summary.dropped[0].reason).toBe("changed during run");
      expect(summary.moved).toBe(0);
    }
  });

  it("AC-4.3 during-run: an add overlapping a user session created mid-run is dropped", async () => {
    const db = setup();
    goal(db);
    agent(plan({
      add: [{ goal_id: 1, title: "Free slot", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", todos: [] }],
    }));
    const summary = await runDuring(db, () => {
      sess(db, { title: "User block", start: "2026-11-13T15:30:00.000Z", end: "2026-11-13T16:30:00.000Z", source: "user", locked: 1 });
    });
    const agentRows = sessions(db).filter((x) => x.source === "agent");
    const user = sessions(db).filter((x) => x.source === "user");
    expect(agentRows.filter((a) => user.some((u) => overlaps(a, u)))).toHaveLength(0);
    expect(summary.dropped).toHaveLength(1);
  });

  it("AC-4.3 during-run: fallback deterministic plan avoids user sessions created mid-run", async () => {
    process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
    const base = fallbackSetup();
    await run(base);
    const picked = sessions(base).filter((x) => x.source === "deterministic");
    expect(picked.length).toBeGreaterThanOrEqual(1);

    const db = fallbackSetup();
    const summary = await runDuring(db, () => {
      for (const p of picked) sess(db, { title: "User busy", start: p.start, end: p.end, source: "user", locked: 1 });
    });
    expect(summary.agent).toBe("fallback");
    const det = sessions(db).filter((x) => x.source === "deterministic");
    const user = sessions(db).filter((x) => x.source === "user");
    expect(user).toHaveLength(picked.length);
    expect(det.filter((d) => user.some((u) => overlaps(d, u)))).toHaveLength(0);
  });

  const addPlan = () => agent(plan({
    add: [{ goal_id: 1, title: "Free slot", start: "2026-11-13T15:00:00.000Z", end: "2026-11-13T16:00:00.000Z", todos: [] }],
  }));
  const lastPlanner = (db: Db) => {
    const r = db.prepare("SELECT summary FROM agent_runs ORDER BY rowid DESC LIMIT 1").get() as { summary: string };
    return (JSON.parse(r.summary) as { planner: { status: string; summary?: Summary & { error?: string } } }).planner;
  };

  it("AC-4.3 during-run: a goal deleted mid-run drops the add; run stays ok with no error", async () => {
    const db = setup();
    goal(db);
    addPlan();
    const summary = await runDuring(db, () => { db.prepare("DELETE FROM goals").run(); });
    const p = lastPlanner(db);
    expect(p.status).toBe("ok");
    expect(summary.error).toBeUndefined();
    expect(sessions(db)).toHaveLength(0);
    expect(summary.dropped).toHaveLength(1);
  });

  it("AC-4.3 during-run: a goal deactivated mid-run drops the add and creates no session", async () => {
    const db = setup();
    goal(db);
    addPlan();
    const summary = await runDuring(db, () => { db.prepare("UPDATE goals SET active=0").run(); });
    expect(lastPlanner(db).status).toBe("ok");
    expect(sessions(db)).toHaveLength(0);
    expect(summary.dropped).toHaveLength(1);
  });

  it("AC-4.3 during-run: fallback creates no deterministic session for a goal deactivated mid-run", async () => {
    process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
    const db = fallbackSetup();
    await runDuring(db, () => { db.prepare("UPDATE goals SET active=0 WHERE kind='gym'").run(); });
    expect(sessions(db).filter((x) => x.source === "deterministic")).toHaveLength(0);
  });

  it("AC-4.3 during-run: data the agent never saw (new goal/event mid-run) makes the next run not skipped", async () => {
    const db = setup();
    goal(db);
    addPlan();
    await runDuring(db, () => {
      goal(db, { title: "Late goal" });
      event(db, { start: "2026-11-14T12:00:00.000Z", end: "2026-11-14T13:00:00.000Z" });
    });
    rmSync(argsFile);
    const second = await run(db, new Date(NOW.getTime() + 60_000));
    expect(second.status).not.toBe("skipped");
    expect(spawned()).toBe(true);
  });
});
