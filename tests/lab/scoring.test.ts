// RED tests for lab scoring (AC-5.1..5.5). Fake data and fake CLI only.
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { encrypt } from "@/lib/crypto";
import { runJudgment } from "@/lib/agent/extractor";
import { EXTRACTION, addUser, seedWizardDone } from "../fixtures/judgment/week";
import { gate, type CalBlock, type GateInputs, type GateRun } from "../../lab/score/gate";
import { metrics } from "../../lab/score/metrics";
import { loadRubric } from "../../lab/rubric";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(PW, "tests/fixtures/planner/fake-claude.mjs");
const EXTRACT_OK = join(PW, "tests/fixtures/planner/extract-valid.json");

vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: async () => ({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } }),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: async () => ({ ok: true, data: { warnings: [], questions: [] } }) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));

const b = (title: string, s: string, e: string, category = "task", ref?: string): CalBlock => ({ title, start: `2026-02-03T${s}:00.000Z`, end: `2026-02-03T${e}:00.000Z`, category, ref });
const inputs: GateInputs = {
  window: { start: "2026-02-03T00:00:00.000Z", end: "2026-02-04T00:00:00.000Z" },
  tz: "UTC",
  frozen: [{ ref: "f1", title: "Locked study", start: "2026-02-03T14:00:00.000Z", end: "2026-02-03T15:00:00.000Z", category: "task" }],
  fixed: [{ ref: "x1", title: "Lecture", start: "2026-02-03T16:00:00.000Z", end: "2026-02-03T17:00:00.000Z" }],
  routines: [{ ref: "r-sleep", kind: "sleep", windowStart: "22:00", windowEnd: "07:00", minMin: 420 }],
  tasks: [{ ref: "t1", title: "Essay", due: "2026-02-03T20:00:00.000Z", estimateMin: 60 }],
  freeFloorMin: 60,
  chunk: { minMin: 30, maxMin: 120 },
};
const clean = (): CalBlock[] => [
  b("Sleep", "00:00", "07:30", "routine", "r-sleep"),
  b("Locked study", "14:00", "15:00", "task", "f1"),
  b("Lecture", "16:00", "17:00", "fixed", "x1"),
  b("Essay", "10:00", "11:00", "task", "t1"),
];
const run = (calendar: CalBlock[], validation: GateRun["validation"] = []): GateRun => ({ calendar, validation, inputs });

describe("AC-5.1 gate: overlaps and blocking violations", () => {
  it("AC-5.1 overlapping plan fails with an overlap reason", () => {
    const r = gate(run([...clean(), b("Extra", "10:30", "11:30", "task", "t2")]));
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ").toLowerCase()).toContain("overlap");
  });
  it("AC-5.1 clean plan passes", () => {
    expect(gate(run(clean()))).toEqual({ pass: true, reasons: [] });
    expect(gate(run([...clean(), b("Dup", "10:00", "11:00", "task", "t3")])).pass).toBe(false); // and it is not a rubber stamp
  });
  it("AC-5.1 blocking validation error fails; unplaced overlap error does not", () => {
    expect(gate(run(clean(), [{ code: "routine-missing", severity: "error", text: "no meal" }])).pass).toBe(false);
    expect(gate(run(clean(), [{ code: "overlap", severity: "error", text: "fixed vs frozen" }])).pass).toBe(true);
  });
});

describe("AC-5.2 gate: protected blocks", () => {
  it("AC-5.2 frozen block moved (to a free slot) is rejected, naming it", () => {
    const cal = clean().map((x) => (x.ref === "f1" ? b("Locked study", "12:00", "13:00", "task", "f1") : x));
    const r = gate(run(cal));
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/Locked study|f1/);
  });
  it("AC-5.2 touching blocks (end == start) are not overlaps and pass", () => {
    const cal = [...clean(), b("Walk", "15:00", "16:00", "task", "t9")]; // touches Locked study (end 15:00) and Lecture (start 16:00)
    expect(gate(run(cal))).toEqual({ pass: true, reasons: [] });
  });
  it("AC-5.2 frozen block missing is rejected", () => {
    expect(gate(run(clean().filter((x) => x.ref !== "f1"))).pass).toBe(false);
  });
  it("AC-5.2 fixed block dropped and task ending after due are rejected", () => {
    expect(gate(run(clean().filter((x) => x.ref !== "x1"))).pass).toBe(false);
    expect(gate(run(clean().map((x) => (x.ref === "t1" ? b("Essay", "20:00", "21:00", "task", "t1") : x)))).pass).toBe(false);
  });
  it("AC-5.2 sleep dropped is rejected", () => {
    expect(gate(run(clean().filter((x) => x.ref !== "r-sleep"))).pass).toBe(false);
  });
  it("AC-5.2 sleep shrunk below its minimum is rejected", () => {
    const cal = clean().map((x) => (x.ref === "r-sleep" ? b("Sleep", "00:00", "05:00", "routine", "r-sleep") : x));
    const r = gate(run(cal));
    expect(r.reasons.length).toBeGreaterThan(0);
    expect(r.pass).toBe(false);
  });
  it("AC-5.2 routine outside its window beyond 2h widening is rejected", () => {
    const lunch = { ref: "r-lunch", kind: "meal", windowStart: "11:30", windowEnd: "14:00", minMin: 30 };
    const withLunch: GateInputs = { ...inputs, routines: [...inputs.routines, lunch] };
    const cal = [...clean(), b("Lunch", "18:00", "18:30", "routine", "r-lunch")];
    const r = gate({ calendar: cal, validation: [], inputs: withLunch });
    expect(r.reasons.length).toBeGreaterThan(0);
    expect(r.pass).toBe(false);
  });
});

describe("AC-5.3 metrics", () => {
  it("AC-5.3 every metric is finite, ratios and score in [0,1], churn number with prev", () => {
    const m = metrics(run(clean()), clean());
    for (const v of [m.mealSleepHit, m.freeFloorMet, m.blockSizeShare, m.score]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(Number.isFinite(m.fragmentation.shortBlocksPerDay)).toBe(true);
    expect(Number.isFinite(m.fragmentation.gaps)).toBe(true);
    expect(m.score).toBeGreaterThan(0);
  });
  it("AC-5.3 clean plan pins: slack 9h, meal/sleep hit 1, churn 0 against an identical prev", () => {
    const m = metrics(run(clean()), clean());
    expect(m.deadlineSlack?.minH).toBe(9); // Essay ends 11:00, due 20:00
    expect(m.mealSleepHit).toBe(1);
    expect(m.churn).toBe(0);
  });
  it("AC-5.3 churn is null without prev", () => {
    const m = metrics(run(clean()));
    expect(m.churn).toBeNull();
    expect(m.score).toBeGreaterThan(0);
  });
  it("AC-5.3 dropping sleep lowers mealSleepHit and score", () => {
    const base = metrics(run(clean()));
    const cal = clean().filter((x) => x.ref !== "r-sleep");
    const m = metrics(run(cal));
    expect(m.mealSleepHit).toBeLessThan(base.mealSleepHit);
    expect(m.score).toBeLessThan(base.score);
  });
  it("AC-5.3 moving a block raises churn above 0", () => {
    const moved = clean().map((x) => (x.ref === "t1" ? b("Essay", "12:00", "13:00", "task", "t1") : x));
    expect(metrics(run(moved), clean()).churn).toBeGreaterThan(0);
  });
  it("AC-5.3 a fragmented plan has short blocks and a lower block-size share and score", () => {
    const base = metrics(run(clean()));
    const frag = [...clean().filter((x) => x.ref !== "t1"), ...["10:00", "11:00", "12:00", "13:00"].map((s, i) => b("Essay", s, `${s.slice(0, 2)}:15`, "task", "t1"))];
    const m = metrics(run(frag));
    expect(m.fragmentation.shortBlocksPerDay).toBeGreaterThan(0);
    expect(m.blockSizeShare).toBeLessThan(base.blockSizeShare);
    expect(m.score).toBeLessThan(base.score);
  });
});

describe("AC-5.4 rubric", () => {
  it("AC-5.4 loads version, criteria and bar", () => {
    const r = loadRubric();
    expect(r.version).not.toBe("");
    expect(r.criteria.length).toBeGreaterThanOrEqual(6);
    expect(r.bar).toMatchObject({ criticMean: 4.0, criticMin: 3, metricsScore: 0.85, mealSleepHit: 0.95 });
    expect([r.K, r.tolerance, r.candidatesPerRound]).toEqual([3, 0.3, 3]);
  });
  it("AC-5.4 hash is stable and changes when the file changes", () => {
    const a = loadRubric().hash;
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(loadRubric().hash).toBe(a);
    const tmp = join(mkdtempSync(join(tmpdir(), "rubric-")), "rubric.md");
    copyFileSync(join(PW, "lab/rubric.md"), tmp);
    writeFileSync(tmp, readFileSync(tmp, "utf8") + "\nx\n");
    expect(loadRubric(tmp).hash).not.toBe(a);
  });
  it("AC-5.4 loader reads K, tolerance and a bar value from the file it is given", () => {
    const src = join(PW, "lab/rubric.md");
    expect(existsSync(src), "lab/rubric.md exists").toBe(true);
    const text = readFileSync(src, "utf8");
    const edited = text.replace(/("K"\s*:\s*)[\d.]+/, "$17").replace(/("tolerance"\s*:\s*)[\d.]+/, "$10.55").replace(/("criticMean"\s*:\s*)[\d.]+/, "$14.5");
    expect(edited).not.toBe(text);
    const tmp = join(mkdtempSync(join(tmpdir(), "rubric-")), "rubric.md");
    writeFileSync(tmp, edited);
    const r = loadRubric(tmp);
    expect([r.K, r.tolerance, r.bar.criticMean]).toEqual([7, 0.55, 4.5]);
  });
});

describe("AC-5.5 seams", () => {
  const saved = { ...process.env };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
  afterEach(() => { vi.useRealTimers(); process.env = { ...saved }; });

  it("AC-5.5 dry-run runPlanner result exposes validation and full inputs, frozen sessions included", async () => {
    const db = openDb(":memory:");
    migrate(db);
    addUser(db, "u-a");
    seedWizardDone(db, "u-a");
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), "u-a", "America/New_York", "{}");
    // A user-made session is frozen: the planner must plan around it.
    db.prepare("INSERT INTO planned_sessions(id,user_id,title,start,end,status,source) VALUES(?,?,?,?,?,?,?)").run("ps-keep", "u-a", "Keep me", "2026-02-03T15:00:00.000Z", "2026-02-03T16:00:00.000Z", "planned", "user");
    const r = (await runPlanner({ id: "u-a", email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: new Date(), db }, { dryRun: true })) as unknown as { validation?: unknown; inputs?: Record<string, unknown> };
    expect(Array.isArray(r.validation)).toBe(true);
    const i = r.inputs!;
    expect(Object.keys(i ?? {})).toEqual(expect.arrayContaining(["window", "frozen", "fixed", "routines", "tasks", "freeFloorMin", "chunk"]));
    expect(typeof (i.window as { start: string }).start).toBe("string");
    for (const k of ["frozen", "fixed", "routines", "tasks"]) expect(Array.isArray(i[k]), k).toBe(true);
    expect(typeof i.freeFloorMin).toBe("number");
    expect(i.chunk).toMatchObject({ minMin: expect.any(Number), maxMin: expect.any(Number) });
    expect((i.frozen as { title: string }[]).some((f) => f.title === "Keep me")).toBe(true);
    void EXTRACTION;
  });
  // Skipped: a blocked/error-path dry run (validation errors) needs a scenario that cannot be placed; not seedable without planner internals.
  it("AC-5.5 run-one end to end records validation array, inputs.window and calendar refs", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "runone-"));
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const scDir = join(tmp, "sc1");
    mkdirSync(scDir);
    const sdb = openDb(join(scDir, "db.sqlite"));
    migrate(sdb);
    sdb.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "sub-u1", "d@x.test", "D");
    sdb.prepare("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES('u1',5,'completed','[1,2,3,4,5]')").run();
    sdb.prepare("INSERT INTO user_settings (user_id, timezone) VALUES (?,?)").run("u1", "America/New_York");
    sdb.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, access_token_enc, refresh_token_enc, expires_at) VALUES (?,?,?,?,?,?,?)").run("la1", "u1", "google", "g-1", encrypt("t"), encrypt("r"), "2099-01-01T00:00:00Z");
    sdb.prepare("INSERT INTO todos (id, user_id, title, due_at, estimate_min) VALUES (?,?,?,?,?)").run("t1", "u1", "Task one", "2026-11-17T17:00:00Z", 60);
    sdb.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)").run("tb1", "u1", "task", "Tasks", "[0,1,2,3,4,5,6]", 0, 1440, 90, "[]"); // task work only lands in a task block
    sdb.close();
    writeFileSync(join(scDir, "scenario.json"), JSON.stringify({ id: "sc1", now: "2026-11-15T15:00:00Z" }));
    const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));
    const { productionCandidate, writeCandidate } = await load("lab/candidate.ts");
    const cand = join(tmp, "cand");
    await writeCandidate(cand, productionCandidate());
    Object.assign(process.env, { LAB_DIR: join(tmp, "lab"), PLANNER_CLAUDE_BIN: FAKE_CLAUDE, FAKE_CLAUDE_FIXTURE: join(PW, "tests/lab/fixtures/plan-empty.json"), FAKE_CLAUDE_FIXTURE_EXTRACTOR: EXTRACT_OK, FAKE_CLAUDE_FIXTURE_REVIEWER: join(PW, "tests/fixtures/planner/review-valid.json") });
    const { runCandidate } = await load("lab/harness/index.ts");
    const [res] = (await runCandidate(cand, [{ id: "sc1", kind: "weekly", set: "a", now: "2026-11-15T15:00:00Z", dir: scDir }], { worktree: PW, outDir: join(tmp, "out"), env: { ...process.env } })) as { status: string; validation: unknown; inputs?: { window?: unknown }; calendar: { ref?: string }[] }[];
    expect(res.status).toBe("ok");
    expect(Array.isArray(res.validation)).toBe(true);
    expect(res.inputs?.window).toBeDefined();
    expect(res.calendar.some((c) => typeof c.ref === "string"), "planner refs survive into the calendar").toBe(true);
  }, 120_000);

  const spawnArgs = async (env: Record<string, string | undefined>) => {
    const argsFile = join(mkdtempSync(join(tmpdir(), "args-")), "a.json");
    Object.assign(process.env, { PLANNER_CLAUDE_BIN: FAKE_CLAUDE, FAKE_CLAUDE_ARGS_FILE: argsFile, FAKE_CLAUDE_FIXTURE: EXTRACT_OK });
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    const { runJudgment: rj } = await vi.importActual<typeof import("@/lib/agent/extractor")>("@/lib/agent/extractor");
    await rj("extractor", {}, { type: "object" }, (v) => v);
    return JSON.parse(readFileSync(argsFile, "utf8")) as string[];
  };
  it("AC-5.5 PLANNER_CLAUDE_NO_PERSIST=1 adds --no-session-persistence; unset leaves args identical", async () => {
    const off = await spawnArgs({ PLANNER_CLAUDE_NO_PERSIST: undefined });
    const on = await spawnArgs({ PLANNER_CLAUDE_NO_PERSIST: "1" });
    expect(off).not.toContain("--no-session-persistence");
    expect(on).toContain("--no-session-persistence");
    expect(on.filter((x) => x !== "--no-session-persistence")).toEqual(off);
    void runJudgment;
  });
});

describe("BUG2 gate: overlaps need a planner-placed block; excused sleep shortfall", () => {
  // Fixed/frozen blocks carry no ref here, so only matching by title and time can tell they are not planner-placed.
  const fx = { title: "Fixed A", start: "2026-02-03T09:00:00.000Z", end: "2026-02-03T11:00:00.000Z" };
  const fy = { title: "Fixed B", start: "2026-02-03T10:00:00.000Z", end: "2026-02-03T12:00:00.000Z" };
  const base = (): CalBlock[] => [b("Sleep", "00:00", "07:30", "routine", "r-sleep")];
  const inp = (o: Partial<GateInputs>): GateInputs => ({ ...inputs, frozen: [], fixed: [], tasks: [], ...o });
  const cal = (...x: { title: string; start: string; end: string }[]): CalBlock[] => [...base(), ...x.map((y) => ({ ...y, category: "fixed" }))];

  it("BUG2: two overlapping fixed blocks (no refs) are not a failure", () => {
    const r = gate({ calendar: cal(fx, fy), validation: [], inputs: inp({ fixed: [fx, fy] }) });
    expect(r).toEqual({ pass: true, reasons: [] });
  });
  it("BUG2: a frozen block overlapping a fixed block (no refs) is not a failure", () => {
    const r = gate({ calendar: cal(fx, fy), validation: [], inputs: inp({ frozen: [{ ...fx, category: "task" }], fixed: [fy] }) });
    expect(r).toEqual({ pass: true, reasons: [] });
  });
  it("BUG2 control: a planner-placed block overlapping a fixed block still fails", () => {
    const r = gate({ calendar: [...cal(fx), b("Essay", "10:00", "11:00", "task", "t1")], validation: [], inputs: inp({ fixed: [fx] }) });
    expect(r.pass).toBe(false);
  });

  const short = { code: "routine-short", severity: "warning", ref: "r-sleep", date: "2026-02-03", text: "Sleep got 360 of 420 min" };
  const sleep6 = b("Sleep", "00:00", "06:00", "routine", "r-sleep");
  it("BUG2: sleep short because fixed commitments fill the rest of the day, already warned -> not a failure", () => {
    const all = { title: "Shift", start: "2026-02-03T06:00:00.000Z", end: "2026-02-04T00:00:00.000Z" };
    const r = gate({ calendar: [sleep6, { ...all, category: "fixed", ref: "x1" }], validation: [short], inputs: inp({ fixed: [{ ...all, ref: "x1" }] }) } as GateRun);
    expect(r).toEqual({ pass: true, reasons: [] });
  });
  it("BUG2: sleep shortened while free time was available fails even with the warning", () => {
    const lec = { title: "Lecture", start: "2026-02-03T16:00:00.000Z", end: "2026-02-03T17:00:00.000Z" };
    const r = gate({ calendar: [sleep6, { ...lec, category: "fixed", ref: "x1" }], validation: [short], inputs: inp({ fixed: [{ ...lec, ref: "x1" }] }) } as GateRun);
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/sleep/i);
  });
  it("BUG2: sleep short with no planner warning fails", () => {
    const all = { title: "Shift", start: "2026-02-03T06:00:00.000Z", end: "2026-02-04T00:00:00.000Z" };
    const r = gate({ calendar: [sleep6, { ...all, category: "fixed", ref: "x1" }], validation: [], inputs: inp({ fixed: [{ ...all, ref: "x1" }] }) });
    expect(r.pass).toBe(false);
  });
});
