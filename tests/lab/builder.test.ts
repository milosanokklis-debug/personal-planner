// RED tests for the lab builder (AC-7.x): scenario dates, phase machine, builder, pre-checks. Fake CLI and fake runner only.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-builder.mjs", import.meta.url));
const ENV_KEYS = ["LAB_DIR", "LAB_CLAUDE_BIN", "LAB_CLAUDE_CONFIG_DIR", "LAB_BACKOFF_MS"];
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));

let saved: Record<string, string | undefined>;
let tmp: string;
const dirs: string[] = [];
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  tmp = mkdtempSync(join(tmpdir(), "builder-"));
  process.env.LAB_DIR = join(tmp, "lab");
  process.env.LAB_BACKOFF_MS = "20";
});
afterEach(() => {
  for (const k of ENV_KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  for (const d of [tmp, ...dirs.splice(0)]) rmSync(d, { recursive: true, force: true });
});

// ---- AC-7.5 scenario dates -------------------------------------------------
const T = "2026-06-10T12:00:00.000Z";
const DAY = 86_400_000;
function seedSnapshot(dir: string) {
  const path = join(dir, "planner.db");
  const db = openDb(path);
  migrate(db);
  db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "sub-u1", "dana.test@example.com", "Dana");
  db.prepare("INSERT INTO user_settings (user_id, timezone) VALUES (?,?)").run("u1", "UTC");
  const ev = db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES (?,?,?,?,?,?,?)');
  const todo = db.prepare("INSERT INTO todos (id, user_id, title, due_at) VALUES (?,?,?,?)");
  const per = db.prepare('INSERT INTO academic_periods (id, user_id, kind, title, "start", "end") VALUES (?,?,?,?,?,?)');
  // Activity near T, years in the future and in the far past.
  for (const [i, d] of ["2026-06-02", "2026-06-10", "2026-06-17", "2026-06-24", "2026-07-01", "2026-07-08", "2040-03-05", "2040-03-12", "2020-01-08"].entries())
    ev.run(`ev${i}`, "u1", "google", `x${i}`, `E${i}`, `${d}T15:00:00Z`, `${d}T16:00:00Z`);
  // In-range heavy week (2026-06-22..28): 3 deadlines. Out-of-range heavier weeks: 2040 (8) and 2020 (6).
  for (let i = 0; i < 3; i++) todo.run(`n${i}`, "u1", `Near ${i}`, `2026-06-2${3 + i}T17:00:00Z`);
  for (let i = 0; i < 8; i++) todo.run(`f${i}`, "u1", `Far ${i}`, `2040-03-1${i}T17:00:00Z`);
  for (let i = 0; i < 6; i++) todo.run(`p${i}`, "u1", `Past ${i}`, `2020-01-1${i}T17:00:00Z`);
  // Breaks: 2020 sorts first, 2040 last; only the 2026-06-30 one is in range.
  per.run("b1", "u1", "break", "Old break", "2020-03-02", "2020-03-08");
  per.run("b2", "u1", "break", "Near break", "2026-06-30", "2026-07-05");
  per.run("b3", "u1", "break", "Future break", "2040-03-05", "2040-03-10");
  db.close();
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ user_id: "u1", taken_at: T, source: "test" }));
  return path;
}
const buildAt = async (out: string) => {
  const { buildScenarios } = await load("lab/scenarios.ts");
  const snap = join(tmp, "snap");
  rmSync(snap, { recursive: true, force: true });
  (await import("node:fs")).mkdirSync(snap, { recursive: true });
  return (await buildScenarios({ snapshotDb: seedSnapshot(snap), outDir: join(tmp, out) })) as { id: string; now: string; kind: string }[];
};

describe("scenario dates", () => {
  it("AC-7.5 every now lies in [T-7d, T+28d]; far data is ignored", async () => {
    const list = await buildAt("a");
    expect(list.length).toBeGreaterThan(0);
    for (const s of list) {
      const t = Date.parse(s.now);
      expect(t, s.id).toBeGreaterThanOrEqual(Date.parse(T) - 7 * DAY);
      expect(t, s.id).toBeLessThanOrEqual(Date.parse(T) + 28 * DAY);
    }
  });
  it("AC-7.5 deadline and holiday picks come from inside the range only", async () => {
    const list = await buildAt("b");
    const dl = list.find((s) => s.kind === "deadline");
    const hol = list.find((s) => s.kind === "holiday");
    expect(dl?.id).toBe("deadline-2026-06-22");
    expect(hol?.id).toBe("holiday-2026-06-29");
  });
  it("AC-7.5 at least 4 weekly points, in range, from distinct weeks, unique ids", async () => {
    const list = await buildAt("c");
    const weekly = list.filter((s) => s.kind === "weekly");
    expect(weekly.length).toBeGreaterThanOrEqual(4);
    for (const s of weekly) {
      const t = Date.parse(s.now);
      expect(t, s.id).toBeGreaterThanOrEqual(Date.parse(T) - 7 * DAY);
      expect(t, s.id).toBeLessThanOrEqual(Date.parse(T) + 28 * DAY);
    }
    expect(new Set(weekly.map((s) => Math.floor(Date.parse(s.now) / (7 * DAY)))).size).toBe(weekly.length);
    expect(new Set(weekly.map((s) => s.id)).size).toBe(weekly.length);
  });
  it("AC-7.5 deterministic: two runs are equal", async () => {
    expect(await buildAt("d1")).toEqual(await buildAt("d2"));
  });
});

// ---- AC-7.2 phase machine --------------------------------------------------
type Round = { bestScore: number; reliable: boolean; defects?: { phase_hint: "A" | "B" | "C" | "D" | null }[] };
const OPTS = { K: 2, epsilon: 0.05 };
async function drive(rounds: Round[], opts = OPTS) {
  const { initialPhaseState, advancePhase } = await load("lab/phases.ts");
  let s = initialPhaseState();
  const trail: string[] = [];
  for (const r of rounds) { s = advancePhase(s, r, opts); trail.push(s.phase); }
  return { s, trail };
}
const flat = (n: number, score = 1): Round[] => Array.from({ length: n }, () => ({ bestScore: score, reliable: true }));

describe("phase machine", () => {
  it("AC-7.2 initial state is phase A, empty", async () => {
    const { initialPhaseState } = await load("lab/phases.ts");
    expect(initialPhaseState()).toEqual({ phase: "A", roundsWithoutImprovement: 0, bestScore: null, plateaus: 0, allPlateaued: false, returnedTo: [], history: [] });
  });
  it("AC-7.2 first round counts as improvement; K non-improving rounds move A to B", async () => {
    const { trail, s } = await drive(flat(3));
    expect(trail).toEqual(["A", "A", "B"]);
    expect(s.plateaus).toBe(1);
    expect(s.roundsWithoutImprovement).toBe(0);
    expect(s.bestScore).toBe(1);
  });
  it("AC-7.2 order A,B,C,D and allPlateaued after K stale rounds in D", async () => {
    const { trail, s } = await drive(flat(9));
    expect(trail).toEqual(["A", "A", "B", "B", "C", "C", "D", "D", "D"]);
    expect(s.allPlateaued).toBe(true);
    expect(s.plateaus).toBe(4);
    expect((await drive(flat(8))).s.allPlateaued).toBe(false);
  });
  it("AC-7.2 epsilon is respected: gains within epsilon do not reset the counter", async () => {
    const sub = [{ bestScore: 1, reliable: true }, { bestScore: 1.03, reliable: true }, { bestScore: 1.04, reliable: true }];
    const { s } = await drive(sub);
    // 1.03 and 1.04 are within epsilon (0.05) of the reference 1.0: no reset, and the reference does not move.
    expect(s.phase).toBe("B");
    expect(s.bestScore).toBe(1);
    // 1.06 clears 1.0 + epsilon. A reference creeping up to 1.04 would see only 0.02 and miss it.
    const { s: next } = await drive([...sub, { bestScore: 1.06, reliable: true }]);
    expect(next.bestScore).toBeCloseTo(1.06);
    expect(next.roundsWithoutImprovement).toBe(0);
    expect(next.history.map((h: { improved: boolean }) => h.improved)).toEqual([true, false, false, true]);
    const { s: up } = await drive([{ bestScore: 1, reliable: true }, { bestScore: 1.1, reliable: true }, { bestScore: 1.2, reliable: true }]);
    expect(up.phase).toBe("A");
    expect(up.bestScore).toBeCloseTo(1.2);
    expect(up.history.map((h: { improved: boolean }) => h.improved)).toEqual([true, true, true]);
  });
  it("AC-7.2 unreliable rounds are recorded but change nothing", async () => {
    const { s } = await drive([{ bestScore: 1, reliable: true }, { bestScore: 9, reliable: false }, { bestScore: 9, reliable: false }, { bestScore: 9, reliable: false }]);
    expect(s.phase).toBe("A");
    expect(s.bestScore).toBe(1);
    expect(s.roundsWithoutImprovement).toBe(0);
    expect(s.history).toHaveLength(4);
    expect(s.history.slice(1).every((h: { reliable: boolean; improved: boolean }) => h.reliable === false && h.improved === false)).toBe(true);
  });
  it("AC-7.2 a defect hint to an earlier phase moves back once; the same target again is ignored", async () => {
    const hint = (p: "A" | "B") => ({ bestScore: 1, reliable: true, defects: [{ phase_hint: p }] });
    const first = await drive([...flat(3), hint("A")]);
    // After 3 flat rounds we are in B; the hint in round 4 moves back to A.
    expect(first.trail[3]).toBe("A");
    expect(first.s.returnedTo).toEqual(["A"]);
    const again = await drive([...flat(3), hint("A"), ...flat(2), hint("A")]);
    expect(again.trail[3]).toBe("A");
    expect(again.trail[6]).not.toBe("A");
    expect(again.s.phase).not.toBe("A");
    expect(again.s.returnedTo).toEqual(["A"]);
  });
  it("AC-7.2 back-move picks the earliest hinted phase and resets the counter; forward hints are ignored", async () => {
    const atC = await drive(flat(5));
    expect(atC.s.phase).toBe("C");
    const { s } = await drive([...flat(5), { bestScore: 1, reliable: true, defects: [{ phase_hint: "B" }, { phase_hint: "A" }, { phase_hint: null }] }]);
    expect(s.phase).toBe("A");
    expect(s.returnedTo).toEqual(["A"]);
    expect(s.roundsWithoutImprovement).toBe(0);
    const fwd = await drive([...flat(1), { bestScore: 1, reliable: true, defects: [{ phase_hint: "D" }] }]);
    expect(fwd.s.phase).toBe("A");
    expect(fwd.s.returnedTo).toEqual([]);
  });
  it("AC-7.2 advancePhase is pure", async () => {
    const { initialPhaseState, advancePhase } = await load("lab/phases.ts");
    const s0 = initialPhaseState();
    const copy = JSON.parse(JSON.stringify(s0));
    const s1 = advancePhase(s0, { bestScore: 1, reliable: true }, OPTS);
    expect(s0).toEqual(copy);
    expect(s1).not.toBe(s0);
    expect(s1.history).toHaveLength(1);
  });
});

// ---- AC-7.1 / 7.4 builder --------------------------------------------------
const parent = { id: "parent-1", parent: null, phase: "A", stages: { extractor: { enabled: true, model: "sonnet" }, reviewer: { enabled: true, model: "sonnet" }, conflict: { enabled: true, model: "sonnet" } }, placement: { marker: "parent" }, instructionsDir: "instructions", gitSha: "abc", rationale: "base" };
const cand = (n: number, code = false) => ({ placement: { marker: `c${n}` }, stages: { extractor: { enabled: n % 2 === 0, model: "haiku" }, reviewer: { enabled: true, model: "opus" }, conflict: { enabled: true, model: "sonnet" } }, limits: { events: n }, prompt_changes: [{ file: "extractor.md", note: `n${n}` }], code_changed: code, rationale: `because ${n}` });
function fakeBuilder(reply: unknown) {
  const d = mkdtempSync(join(tmpdir(), "builder-fake-"));
  dirs.push(d);
  const log = join(d, "log.jsonl");
  const rp = join(d, "reply.json");
  writeFileSync(rp, JSON.stringify(reply));
  const calls = () => { try { return readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return { claude: { bin: FAKE, extraEnv: { FAKE_BUILDER_LOG: log, FAKE_BUILDER_REPLY: rp } }, calls };
}
const tuning = [
  { scenario: { id: "scn-tune-1", split: "tuning" as const }, candidateId: "parent-1", metrics: { mean: 3 }, defects: [{ criterion: "sleep", text: "no sleep", phase_hint: "B" as const }] },
  { scenario: { id: "scn-HELD-OUT-9", split: "heldout" as const }, candidateId: "parent-1", metrics: { mean: 4.4242 }, defects: [{ criterion: "meals", text: "HELDOUT-DEFECT-TEXT", phase_hint: null }] },
];
const bopts = (extra: object = {}) => ({ worktree: tmp, phase: "B" as const, parent, candidatesPerRound: 3, leaderboard: [{ id: "parent-1", phase: "A" as const, score: 3 }], tuning, ...extra });

describe("builder", () => {
  it("AC-7.1 one opus call in the worktree with exact allow/deny tools", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [cand(1)] });
    const r = await runBuilder(bopts({ claude: f.claude }));
    expect(r.ok).toBe(true);
    const calls = f.calls();
    expect(calls).toHaveLength(1);
    const args: string[] = calls[0].args;
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
    expect(args).toContain("--allowedTools");
    const vals = (flag: string) => { const rest = args.slice(args.indexOf(flag) + 1); const e = rest.findIndex((a: string) => a.startsWith("--")); return (e < 0 ? rest : rest.slice(0, e)).flatMap((a: string) => a.split(",")); };
    const allowed = vals("--allowedTools");
    const want = ["Read(./**)", "Glob(./**)", "Grep(./**)", "Edit(./**)", "Write(./**)", "Bash(npm run typecheck)", "Bash(npm run lint)", "Bash(npx vitest run tests/planner*)"];
    expect([...new Set(allowed)].sort()).toEqual([...want].sort());
    expect(args).toContain("--disallowedTools");
    const denied = vals("--disallowedTools");
    expect(denied).toContain("WebFetch");
    expect(denied).toContain("WebSearch");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(JSON.stringify(args)).not.toContain("bypassPermissions");
    expect(await realpath(calls[0].cwd)).toBe(await realpath(tmp));
  });
  it("AC-7.1 heldout scenarios never reach the prompt", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [cand(1)] });
    await runBuilder(bopts({ claude: f.claude }));
    const stdin: string = f.calls()[0]?.stdin ?? "";
    expect(stdin).toContain("scn-tune-1");
    for (const s of ["scn-HELD-OUT-9", "HELDOUT-DEFECT-TEXT", "4.4242", "heldout"]) {
      expect(stdin).not.toContain(s);
      expect(JSON.stringify(f.calls()[0].args)).not.toContain(s);
    }
  });
  it("AC-7.4 proposals become candidate manifests merged over the parent", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [cand(1), cand(2)] });
    const r = await runBuilder(bopts({ claude: f.claude }));
    expect(r.ok).toBe(true);
    expect(r.proposals).toHaveLength(2);
    const ids = r.proposals.map((p: { candidate: { id: string } }) => p.candidate.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((i: string) => i && i !== "parent-1")).toBe(true);
    const p = r.proposals[0];
    expect(p.candidate).toMatchObject({ parent: "parent-1", phase: "B", rationale: "because 1", placement: { marker: "c1" }, limits: { events: 1 }, instructionsDir: "instructions" });
    expect(p.candidate.stages.reviewer.model).toBe("opus");
    expect(p.codeChanged).toBe(false);
    expect(p.promptChanges).toEqual([{ file: "extractor.md", note: "n1" }]);
  });
  it("AC-7.1 keeps at most candidatesPerRound proposals and at most one code change", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [cand(1, true), cand(2, true), cand(3), cand(4), cand(5)] });
    const r = await runBuilder(bopts({ claude: f.claude, candidatesPerRound: 3 }));
    expect(r.proposals).toHaveLength(3);
    expect(r.proposals.filter((p: { codeChanged: boolean }) => p.codeChanged)).toHaveLength(1);
    expect(r.proposals[0].codeChanged).toBe(true);
  });
  it("AC-7.4 a candidate with empty or missing rationale is dropped; a valid sibling is kept", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const { rationale: _r, ...noRationale } = cand(3);
    const f = fakeBuilder({ candidates: [{ ...cand(1), rationale: "" }, noRationale, cand(2)] });
    const r = await runBuilder(bopts({ claude: f.claude }));
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0].candidate.rationale).toBe("because 2");
  });
  it("AC-7.1 an invalid reply gives ok:false with an error and no proposals", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [{ rationale: "" }] });
    const r = await runBuilder(bopts({ claude: f.claude }));
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
    expect(r.proposals).toEqual([]);
  });
});
const realpath = async (p: string) => (await import("node:fs/promises")).realpath(p);

// ---- AC-7.3 pre-checks -----------------------------------------------------
const diffOf = (body: string) => `diff --git a/tests/planner/x.test.ts b/tests/planner/x.test.ts\n--- a/tests/planner/x.test.ts\n+++ b/tests/planner/x.test.ts\n@@ -1,3 +1,3 @@\n${body}\n`;
describe("pre-checks", () => {
  it("AC-7.3 checkTestDiff accepts additions only", async () => {
    const { checkTestDiff } = await load("lab/builder.ts");
    expect(checkTestDiff("")).toMatchObject({ ok: true });
    expect(checkTestDiff(diffOf(' ctx\n+it("new", () => {});\n+test("more", () => {});'))).toMatchObject({ ok: true });
  });
  it("AC-7.3 checkTestDiff rejects deleted test files, removed tests and skip/only", async () => {
    const { checkTestDiff } = await load("lab/builder.ts");
    const del = "diff --git a/tests/planner/x.test.ts b/tests/planner/x.test.ts\ndeleted file mode 100644\n--- a/tests/planner/x.test.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n";
    for (const d of [del, diffOf('+test.skip("a", () => {});'), diffOf('+describe.skip("a", () => {});'), diffOf('+it.todo("a");'), diffOf('+it.skipIf(true)("a", () => {});'), diffOf('-  it("old", () => {});'), diffOf('-test("old", () => {});'), diffOf('+it.skip("a", () => {});'), diffOf('+describe.only("a", () => {});'), diffOf('+xit("a", () => {});'), diffOf('+xdescribe("a", () => {});')]) {
      const r = checkTestDiff(d);
      expect(r.ok, d).toBe(false);
      expect(r.reason).toBeTruthy();
    }
  });
  const runner = (failOn?: string) => {
    const calls: string[][] = [];
    const cwds: string[] = [];
    const fn = async (cmd: string[], cwd: string) => {
      calls.push(cmd);
      cwds.push(cwd);
      return { ok: cmd.join(" ") !== failOn, output: cmd[0] === "git" ? "" : "out" };
    };
    return { fn, calls, cwds };
  };
  it("AC-7.3 all checks pass: ok, diff first then typecheck, lint, vitest in order", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const r = runner();
    expect(await precheckCandidate({ worktree: tmp, runner: r.fn })).toMatchObject({ ok: true });
    expect(r.calls).toEqual([["git", "diff", "HEAD", "--", "tests/"], ["npm", "run", "typecheck"], ["npm", "run", "lint"], ["npx", "vitest", "run", "tests/planner"]]);
    expect(r.cwds).toHaveLength(4);
    expect(r.cwds.every((c) => c === tmp)).toBe(true);
  });
  it("AC-7.3 lint failure stops before vitest and names the step", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const r = runner("npm run lint");
    const out = await precheckCandidate({ worktree: tmp, runner: r.fn });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/lint/);
    expect(r.calls.map((c) => c.join(" "))).toEqual(["git diff HEAD -- tests/", "npm run typecheck", "npm run lint"]);
  });
  it("AC-7.3 vitest failure is reported", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const r = runner("npx vitest run tests/planner");
    const out = await precheckCandidate({ worktree: tmp, runner: r.fn });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/vitest/);
    expect(r.calls).toHaveLength(4);
  });
  it("AC-7.3 a failing git diff call is not ok and stops the chain", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const r = runner("git diff HEAD -- tests/");
    const out = await precheckCandidate({ worktree: tmp, runner: r.fn });
    expect(out.ok).toBe(false);
    expect(r.calls).toHaveLength(1);
  });
  it("AC-7.3 typecheck failure stops the chain and names the step", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const r = runner("npm run typecheck");
    const out = await precheckCandidate({ worktree: tmp, runner: r.fn });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/typecheck/);
    expect(r.calls.map((c) => c.join(" "))).toEqual(["git diff HEAD -- tests/", "npm run typecheck"]);
  });
  it("AC-7.3 a test-skipping diff fails before typecheck runs", async () => {
    const { precheckCandidate } = await load("lab/builder.ts");
    const calls: string[][] = [];
    const fn = async (cmd: string[]) => { calls.push(cmd); return { ok: true, output: cmd[0] === "git" ? diffOf('+it.skip("a", () => {});') : "" }; };
    const out = await precheckCandidate({ worktree: tmp, runner: fn });
    expect(out.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });
});

describe("runChecked", () => {
  const prop = (codeChanged: boolean) => ({ candidate: { id: "c1" }, codeChanged, promptChanges: [] });
  const setup = (failOn?: string) => {
    const events: string[] = [];
    const runner = async (cmd: string[]) => { events.push(cmd.join(" ")); return { ok: cmd.join(" ") !== failOn, output: "" }; };
    const run = async (p: unknown) => { events.push("RUN"); return p; };
    return { events, runner, run };
  };
  it("AC-7.3 a failing check gives status failed and the candidate is not run", async () => {
    const { runChecked } = await load("lab/builder.ts");
    const t = setup("npm run typecheck");
    const r = await runChecked({ worktree: tmp, runner: t.runner, proposal: prop(true), run: t.run });
    expect(r.status).toBe("failed");
    expect(r.reason).toMatch(/typecheck/);
    expect(t.events).not.toContain("RUN");
  });
  it("AC-7.3 passing checks run the candidate once with the proposal, after the checks", async () => {
    const { runChecked } = await load("lab/builder.ts");
    const t = setup();
    const p = prop(true);
    const r = await runChecked({ worktree: tmp, runner: t.runner, proposal: p, run: t.run });
    expect(r).toEqual({ status: "ran", result: p });
    expect(t.events.filter((e) => e === "RUN")).toHaveLength(1);
    expect(t.events.length).toBeGreaterThan(1);
    expect(t.events.at(-1)).toBe("RUN");
  });
  it("AC-7.3 a config-only proposal skips the checks and is run directly", async () => {
    const { runChecked } = await load("lab/builder.ts");
    const t = setup("npm run typecheck");
    const p = prop(false);
    const r = await runChecked({ worktree: tmp, runner: t.runner, proposal: p, run: t.run });
    expect(r).toEqual({ status: "ran", result: p });
    expect(t.events).toEqual(["RUN"]);
  });
});

// ---- AC-8.7 path-scoped permissions (proven with the real CLI: --permission-mode dontAsk + ./** rules) ----
describe("builder path scope", () => {
  it("AC-8.7 file tools are scoped to the worktree (./**), dontAsk mode, Bash stays the same three commands", async () => {
    const { runBuilder } = await load("lab/builder.ts");
    const f = fakeBuilder({ candidates: [cand(1)] });
    await runBuilder(bopts({ claude: f.claude }));
    const args: string[] = f.calls()[0].args;
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    const rest = args.slice(args.indexOf("--allowedTools") + 1);
    const end = rest.findIndex((a: string) => a.startsWith("--"));
    const allowed = (end < 0 ? rest : rest.slice(0, end)).flatMap((a: string) => a.split(","));
    for (const t of ["Read", "Glob", "Grep", "Edit", "Write"]) {
      expect(allowed, t).toContain(`${t}(./**)`);
      expect(allowed, `bare ${t}`).not.toContain(t);
    }
    expect(allowed.filter((a: string) => a.startsWith("Bash"))).toEqual(["Bash(npm run typecheck)", "Bash(npm run lint)", "Bash(npx vitest run tests/planner*)"]);
    expect(args).not.toContain("--dangerously-skip-permissions");
  });
});
