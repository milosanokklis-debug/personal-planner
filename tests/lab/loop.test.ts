// RED tests for lab/loop.ts runLab (AC-8.1..8.5): fake claude bins, fake harness, local bare git remote. No models, no docker.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));
const FB = fileURLToPath(new URL("./fixtures/fake-builder.mjs", import.meta.url));
const FC = fileURLToPath(new URL("./fixtures/fake-critic.mjs", import.meta.url));
const TZ = "America/New_York";
const T = { title: "Zebrafish Seminar K9", todo: "Calibrate Quokka Spectrometer", subj: "Quarterly Zygomorphic Invoice", sender: "Quillon Vandermeer", mail: "quillon.v@zyx-mail.test", user: "dana.zyx@zyx-mail.test" };
const SEEDED = [T.title, T.todo, T.subj, T.sender, T.mail, T.user];
const clean = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const sh = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env: clean(), encoding: "utf8" }).trim();
const jl = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const RUBRIC = (extra = {}) => "# tiny\n\n```json\n" + JSON.stringify({ version: "t", criteria: [{ id: "c1", title: "C one" }], bar: { criticMean: 4, criticMin: 3, metricsScore: 0.5, mealSleepHit: 0, freeFloorMet: 0, gatePass: 1 }, K: 1, tolerance: 0.3, candidatesPerRound: 2, ...extra }) + "\n```\n";

let tmp: string, checkout: string, origin: string, lab: string, rubric: string, saved: Record<string, string | undefined>;
const KEYS = ["LAB_DIR", "LAB_BACKOFF_MS", "LAB_CLAUDE_CONFIG_DIR"];
const f = (n: string) => join(tmp, n);
const reply = (cands: object[]) => { writeFileSync(f("reply.json"), JSON.stringify({ candidates: cands })); };
const cand = (rationale: string, code = false) => ({ placement: {}, stages: { extractor: { enabled: true, model: "sonnet" }, reviewer: { enabled: true, model: "sonnet" }, conflict: { enabled: true, model: "sonnet" } }, prompt_changes: [], code_changed: code, rationale });
const cEnv = (o: Record<string, string> = {}) => ({ FAKE_BUILDER_LOG: f("builder.log"), FAKE_BUILDER_REPLY: f("reply.json"), FAKE_CRITIC_LOG: f("critic.log"), FAKE_CRITIC_STATE: f("critic.state"), FAKE_CRITIC_CRITERIA: "c1", FAKE_CRITIC_SCORE: "5", ...o });

/** Fake harness: one passing calendar per scenario; candidates matching `fail` get a gate-failing calendar. */
const harnessFor = (o: { fail?: RegExp; failScenario?: RegExp; onCall?: (n: number) => void; rateLimitFirst?: boolean; failHeld?: (heldCall: number) => boolean } = {}) => {
  let n = 0, held = 0;
  return async (dir: string, scenarios: { id: string; now: string; set?: string }[]) => {
    const isHeld = scenarios.length > 0 && scenarios.every((x) => x.set === "heldout");
    const heldBad = isHeld && (o.failHeld?.(++held) ?? false);
    n++; o.onCall?.(n);
    const id = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id;
    const cbad = (o.fail?.test(id) ?? false) || heldBad;
    return scenarios.map((s) => {
      if (o.rateLimitFirst && n === 1) return { scenario: s.id, status: "error", error: "429 rate limit", calendar: [], validation: [], questions: [], warnings: [], wall_ms: 1, usage: {} };
      const bad = cbad || (o.failScenario?.test(s.id) ?? false);
      const start = new Date(Date.parse(s.now) + 3600_000).toISOString(), end = new Date(Date.parse(s.now) + 7200_000).toISOString();
      return {
        scenario: s.id, status: "ok", wall_ms: 1, questions: [], warnings: [],
        usage: { extractor: { cost_usd: 0.01, input_tokens: 1, output_tokens: 1 } },
        calendar: [{ title: bad ? "FAILMARK" : "Study block", start, end, category: "task", ref: "t1" }],
        validation: bad ? [{ code: "boom", severity: "error", text: "bad", placed: true }] : [],
        inputs: { window: { start: s.now, end: new Date(Date.parse(s.now) + 7 * 86400_000).toISOString() }, tz: TZ, frozen: [], fixed: [], routines: [], tasks: [], freeFloorMin: 60, chunk: { minMin: 30, maxMin: 180 } },
      };
    });
  };
};

const opts = (o: Record<string, unknown> = {}, env: Record<string, string> = {}) => ({
  checkout, labDir: lab, remote: "origin", builderBin: FB, criticBin: FC, claudeEnv: cEnv(env), rubricPath: rubric,
  harness: harnessFor(), checkRunner: async () => ({ ok: true, output: "" }), ...o,
});
const go = async (o: Record<string, unknown> = {}, env: Record<string, string> = {}) => (await load("lab/loop.ts")).runLab(opts(o, env)) as Promise<{ runId: string; state: string; reason?: string }>;
const outcome = async (p: Promise<{ runId: string; state: string; reason?: string }>) => { try { return await p; } catch (e) { return { runId: "", state: "error", reason: (e as Error).message }; } };
const runDir = (id: string) => join(lab, "runs", id);
const wt = (id: string) => join(lab, "worktrees", id);
const log = (id: string) => sh(origin, "log", "--format=%H", `lab/${id}`).split("\n").filter(Boolean);
const files = (c: string) => sh(origin, "show", "--name-only", "--format=", c).split("\n").filter(Boolean);
const allDiff = (id: string) => sh(origin, "log", "-p", "--format=%B", `lab/${id}`);

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  tmp = mkdtempSync(join(tmpdir(), "loop-"));
  lab = f("lab"); origin = f("origin.git"); checkout = f("checkout"); rubric = f("rubric.md");
  mkdirSync(lab); mkdirSync(checkout);
  process.env.LAB_DIR = lab; process.env.LAB_BACKOFF_MS = "20"; process.env.LAB_CLAUDE_CONFIG_DIR = f("cfg");
  writeFileSync(rubric, RUBRIC());
  sh(tmp, "init", "--bare", "-b", "main", origin);
  sh(checkout, "init", "-b", "main");
  sh(checkout, "config", "user.email", "t@example.com"); sh(checkout, "config", "user.name", "T");
  sh(checkout, "remote", "add", "origin", origin);
  mkdirSync(join(checkout, "lab")); writeFileSync(join(checkout, "lab/rubric.md"), RUBRIC()); writeFileSync(join(checkout, "a.txt"), "a\n");
  sh(checkout, "add", "."); sh(checkout, "commit", "-m", "init"); sh(checkout, "push", "origin", "main");
  mkdirSync(join(checkout, "node_modules"));
  reply([cand(`Tighten gaps near ${T.title} SENTINELR`), cand("Widen blocks")]);
  // Snapshot with distinctive personal strings (4 weeks around 2026-11-15).
  const snap = join(lab, "snapshot"); mkdirSync(snap, { recursive: true });
  const db = openDb(join(snap, "planner.db")); migrate(db);
  db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "s1", T.user, "Dana");
  db.prepare("INSERT INTO user_settings (user_id, timezone) VALUES (?,?)").run("u1", TZ);
  db.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, access_token_enc, refresh_token_enc, expires_at) VALUES (?,?,?,?,?,?,?)").run("la1", "u1", "google", "g", "x", "y", "2099-01-01T00:00:00Z");
  for (let w = 0; w < 4; w++) {
    const day = `2026-11-${String(9 + w * 7).padStart(2, "0")}`;
    db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES (?,?,?,?,?,?,?)').run(`ev${w}`, "u1", "google", `x${w}`, `${T.title} ${w}`, `${day}T15:00:00Z`, `${day}T16:00:00Z`);
    db.prepare("INSERT INTO todos (id, user_id, title, due_at, estimate_min) VALUES (?,?,?,?,?)").run(`t${w}`, "u1", `${T.todo} ${w}`, `${day}T17:00:00Z`, 60);
  }
  db.prepare("INSERT INTO email_items (id, user_id, linked_account_id, message_id, sender, subject, received_at) VALUES (?,?,?,?,?,?,?)").run("m1", "u1", "la1", "mm1", `${T.sender} <${T.mail}>`, T.subj, "2026-11-14T10:00:00Z");
  db.close();
  writeFileSync(join(snap, "meta.json"), JSON.stringify({ user_id: "u1", taken_at: "2026-11-15T12:00:00Z", source: "file" }));
});
afterEach(() => {
  for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tmp, { recursive: true, force: true });
});

describe("AC-8.1 setup", () => {
  it("AC-8.1: errors 'run lab snapshot first' when the snapshot is missing", async () => {
    rmSync(join(lab, "snapshot"), { recursive: true });
    const r = await outcome(go({ maxRounds: 1 }));
    expect(r.state).toBe("error");
    expect(r.reason).toMatch(/lab snapshot first/);
  });

  it("AC-8.1: builds scenarios when missing; run id, branch, worktree, node_modules, rubric hash", async () => {
    expect(existsSync(join(lab, "scenarios"))).toBe(false);
    const r = await go({ maxRounds: 1 });
    expect(existsSync(join(lab, "scenarios/index.json"))).toBe(true);
    expect(r.runId).toMatch(/^run-\d{4}-\d{2}-\d{2}-1$/);
    expect(sh(checkout, "rev-parse", "--verify", `lab/${r.runId}`)).toMatch(/^[0-9a-f]{40}$/);
    expect(existsSync(join(wt(r.runId), "node_modules"))).toBe(true);
    const { loadRubric } = await load("lab/rubric.ts");
    const st = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8"));
    expect(st.rubric_hash).toBe(loadRubric(rubric).hash);
    expect(st.branch).toBe(`lab/${r.runId}`);
  });
});

describe("AC-8.2 round pipeline", () => {
  it("AC-8.2: one commit per round on the run branch, pushed with lab/history/<n>.md and BEST.md; scores and rationale only", async () => {
    const r = await go({ maxRounds: 2 });
    expect(r.state).toBe("stopped");
    const commits = log(r.runId);
    expect(commits.length).toBe(2 + 1); // two round commits on top of init
    expect(sh(wt(r.runId), "rev-parse", "HEAD")).toBe(commits[0]);
    for (const [i, c] of [commits[1], commits[0]].entries()) {
      const fl = files(c);
      expect(fl).toContain(`lab/history/${i + 1}.md`);
      expect(fl).toContain("lab/history/BEST.md");
    }
    const h = sh(origin, "show", `lab/${r.runId}:lab/history/1.md`);
    expect(h).toMatch(/\d\.\d/);
    expect(h).toContain("Widen blocks");
    expect(h).not.toContain(T.title);
    expect(h).not.toContain("SENTINELR");
    expect(existsSync(join(runDir(r.runId), "rounds/1"))).toBe(true);
    expect(readdirSync(join(runDir(r.runId), "rounds/1")).length).toBeGreaterThan(0);
  });

  it("AC-8.2: nothing personal reaches any commit; a code candidate touching a seeded string is rejected from the commit", async () => {
    reply([cand("code tweak", true), cand("config only")]);
    const r = await go({ maxRounds: 1 }, { FAKE_CRITIC_DEFECT: `Overlaps "${T.title} 1" badly SENTINELQ`, FAKE_BUILDER_TOUCH: `src/lib/planner/probe.ts=export const x = "${T.todo}";\n` });
    const diff = allDiff(r.runId).toLowerCase();
    for (const s of SEEDED) expect(diff, s).not.toContain(s.toLowerCase());
    expect(diff).not.toContain("sentinelq");
    expect(files(log(r.runId)[0])).not.toContain("src/lib/planner/probe.ts");
    const trace = readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8") + readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8");
    expect(trace).toMatch(/reject|refus|personal|scrub/i);
  });

  it("review: builder edits outside the planner/instructions/tests allowlist are rejected before commit", async () => {
    reply([cand("code tweak", true)]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: "src/lib/planner/ok.ts=export const x = 1;\n\u0001lab/evil.ts=export const y = 1;\n" });
    const fl = files(log(r.runId)[0]);
    expect(fl).not.toContain("lab/evil.ts");
    expect(fl).not.toContain("src/lib/planner/ok.ts");
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).toMatch(/code-rejected/);
  });

  it("review: critic block_ref and start are redacted before they reach the builder", async () => {
    await go({ maxRounds: 2 }, { FAKE_CRITIC_DEFECT: "gap too small", FAKE_CRITIC_REF: `${T.title} 1` });
    const calls = jl(f("builder.log"));
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) expect(JSON.stringify(c).toLowerCase()).not.toContain(T.title.toLowerCase());
  });

  it("AC-8.2: control: a clean code candidate's src file is committed", async () => {
    reply([cand("code tweak", true)]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: "src/lib/planner/probe.ts=export const x = 1;\n" });
    expect(files(log(r.runId)[0])).toContain("src/lib/planner/probe.ts");
  });

  it("AC-8.2: builder input has tuning data only, no held-out scenario ids or personal strings", async () => {
    const r = await go({ maxRounds: 2 }, { FAKE_CRITIC_DEFECT: `Overlaps "${T.title} 1" near ${T.todo} 2` });
    const { loadScenarios } = await load("lab/scenarios.ts");
    const sc = (await loadScenarios()) as { id: string; set: string }[];
    const held = sc.filter((s) => s.set === "heldout"), tune = sc.filter((s) => s.set === "tuning");
    expect(held.length, "snapshot yields held-out scenarios").toBeGreaterThan(0);
    expect(tune.length).toBeGreaterThan(0);
    const calls = jl(f("builder.log"));
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      const blob = JSON.stringify(c);
      for (const s of held) expect(blob).not.toContain(s.id);
      for (const s of SEEDED) expect(blob.toLowerCase()).not.toContain(s.toLowerCase());
    }
    expect(r.runId).toBeTruthy();
  });

  it("AC-8.2: harness runs production anchor + every candidate on tuning, then the best again on held-out", async () => {
    const seen: { id: string; sc: { id: string; set: string }[] }[] = [];
    const h = async (dir: string, sc: { id: string; set: string; now: string }[]) => {
      seen.push({ id: (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id, sc });
      return harnessFor()(dir, sc);
    };
    await go({ maxRounds: 1, harness: h });
    const ids = seen.map((s) => s.id);
    expect(ids).toContain("production");
    expect(seen.filter((s) => s.sc.every((x) => x.set === "tuning")).length).toBe(3); // production + 2 candidates
    const held = seen.filter((s) => s.sc.length && s.sc.every((x) => x.set === "heldout"));
    expect(held.length).toBe(1);
    expect(held[0].id).not.toBe("production");
  });

  it("a candidate below the production anchor is not best, not parent, and not flagged on the leaderboard", async () => {
    const h = async (dir: string, sc: { id: string; now: string; set?: string }[]) => {
      const id = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id;
      const rs = (await harnessFor()(dir, sc)) as { calendar: { start: string; end: string }[] }[];
      if (id !== "production") for (const r of rs) for (const c of r.calendar) c.end = new Date(Date.parse(c.start) + 600_000).toISOString(); // worse metrics than the anchor
      return rs;
    };
    const r = await go({ maxRounds: 1, harness: h });
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { candidate: string; gate: string; quality: number; best: boolean }[];
    const prod = rows.find((x) => x.candidate === "production");
    const cands = rows.filter((x) => x.candidate !== "production" && x.gate === "pass");
    expect(cands.length).toBeGreaterThan(0);
    for (const c of cands) expect(c.quality).toBeLessThan(prod ? prod.quality : Infinity);
    expect(rows.filter((x) => x.best)).toEqual([]);
    const st = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8"));
    expect(st.best).toBeNull();
    expect(st.parent).toBeUndefined();
  });

  it("AC-8.2: a gate-failed candidate is never shown to the critic and is not best", async () => {
    const r = await go({ maxRounds: 1, harness: harnessFor({ fail: /-A2-/ }) });
    const critic = jl(f("critic.log")).map((c) => c.stdin as string);
    expect(critic.length).toBeGreaterThan(0);
    for (const s of critic) expect(s).not.toContain("FAILMARK");
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { candidate: string; gate: string; best: boolean }[];
    const bad = rows.find((x) => /-A2-/.test(x.candidate))!;
    expect(bad.gate).not.toBe("pass");
    expect(bad.best).toBe(false);
  });

  it("AC-8.2: critic never receives candidate identity or cost", async () => {
    const r = await go({ maxRounds: 1 });
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { candidate: string }[];
    const critic = jl(f("critic.log")).map((c) => c.stdin as string).join("\n");
    expect(critic).toContain("=== Calendar A ===");
    for (const x of rows) expect(critic).not.toContain(x.candidate);
    expect(critic).not.toMatch(/production|cost|usd|manifest/i);
  });
});

describe("AC-8.3 stop rules", () => {
  it("AC-8.3: bar met on every held-out scenario in two reliable rounds in a row -> done", async () => {
    const r = await go({});
    expect(r.state).toBe("done");
    const st = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8"));
    expect(st.round).toBe(2);
    expect(st.reliableStreak).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("AC-8.3: bar met on tuning but missed on one held-out scenario -> not done", async () => {
    const r = await go({ maxRounds: 3, harness: harnessFor({ failHeld: () => true }) });
    expect(r.state).toBe("stopped");
  }, 30_000);

  it("AC-8.3: bar met in non-consecutive rounds -> not done", async () => {
    const r = await go({ maxRounds: 3, harness: harnessFor({ failHeld: (k) => k === 2 }) });
    expect(r.state).toBe("stopped");
    expect(JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8")).reliableStreak).toBeLessThan(2);
  }, 30_000);

  it("AC-8.3: with no limits a run continues past a round where the bar is not met", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const ac = new AbortController();
    const r = await go({ signal: ac.signal, harness: harnessFor({ onCall: (n) => { if (n > 60) ac.abort(); } }) });
    expect(JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8")).round).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("AC-8.3: all phases plateaued -> done", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const r = await go({});
    expect(r.state).toBe("done");
    expect(r.reason).toMatch(/plateau/i);
  }, 30_000);

  it("AC-8.3: maxRounds stops with a reason; maxHours too; unset means no limit", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const a = await go({ maxRounds: 1 });
    expect(a.state).toBe("stopped");
    expect(a.reason).toMatch(/round/i);
    const b = await go({ newRun: true, maxHours: 1e-9 });
    expect(b.state).toBe("stopped");
    expect(b.runId).not.toBe(a.runId);
    expect(b.reason).toMatch(/hour|time/i);
    const c = await go({ newRun: true });
    expect(c.state).toBe("done"); // no limit applied: ran to plateau
  }, 30_000);
});

describe("AC-8.4 rate limits", () => {
  it("AC-8.4: builder rate-limit errors are retried with a backoff event; no round fails", async () => {
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_STATE: f("b.state"), FAKE_BUILDER_RATELIMIT_FIRST: "1" });
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).toMatch(/backoff|rate.?limit/i);
    expect(r.state).toBe("stopped");
    expect(Number(readFileSync(f("b.state"), "utf8"))).toBeGreaterThanOrEqual(2);
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { gate: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((x) => x.gate === "pass")).toBe(true);
    expect(readFileSync(join(runDir(r.runId), "status.json"), "utf8")).not.toMatch(/"last_error": "(?!null)/);
  });

  it("AC-8.4: critic rate limit first, then success", async () => {
    writeFileSync(f("cr.json"), JSON.stringify(["ratelimit"]));
    const r = await go({ maxRounds: 1 }, { FAKE_CRITIC_REPLIES: f("cr.json") });
    expect(r.state).toBe("stopped");
    expect(jl(f("critic.log")).length).toBeGreaterThanOrEqual(2);
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).toMatch(/backoff|rate.?limit/i);
  });

  it("AC-8.4: a harness rate-limit failure is retried, not scored as a failure", async () => {
    const h = harnessFor({ rateLimitFirst: true });
    const ids: string[] = [];
    const r = await go({ maxRounds: 1, harness: async (d: string, s: { id: string; now: string }[]) => { ids.push((JSON.parse(readFileSync(join(d, "manifest.json"), "utf8")) as { id: string }).id); return h(d, s); } });
    expect(r.state).toBe("stopped");
    expect(ids.filter((i) => i === "production").length).toBeGreaterThanOrEqual(2);
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { candidate: string; gate: string }[];
    expect(rows.find((x) => x.candidate === "production")?.gate).toBe("pass");
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).toMatch(/backoff|rate.?limit/i);
  });
});

describe("AC-8.5 stop, resume, locks", () => {
  const abortInRound2 = async (extra: Record<string, unknown> = {}) => {
    const ac = new AbortController();
    const calls = { n: 0 };
    const h = harnessFor();
    const r = await go({ signal: ac.signal, ...extra, harness: async (d: string, s: { id: string; now: string }[]) => {
      if (existsSync(join(lab, "runs")) && readdirSync(join(lab, "runs")).some((id) => existsSync(join(lab, "runs", id, "rounds/1"))) && ++calls.n === 1) ac.abort();
      return h(d, s);
    } });
    return r;
  };

  it("AC-8.5: abort mid-round -> stopped, state saved, lock released, status stopped", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const r = await abortInRound2();
    expect(r.state).toBe("stopped");
    expect(existsSync(join(runDir(r.runId), "state.json"))).toBe(true);
    expect(existsSync(join(lab, "lock"))).toBe(false);
    expect(JSON.parse(readFileSync(join(runDir(r.runId), "status.json"), "utf8")).state).toBe("stopped");
    expect(readFileSync(join(lab, "current"), "utf8").trim()).toBe(r.runId);
    const done = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8")).round as number;
    expect(log(r.runId).length).toBe(done + 1); // aborted round left no commit on origin
    expect(sh(wt(r.runId), "status", "--porcelain")).toBe("");
  });

  it("AC-8.5: runLab again resumes the same run and continues round numbering; newRun starts fresh", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const a = await abortInRound2();
    const done1 = JSON.parse(readFileSync(join(runDir(a.runId), "state.json"), "utf8")).round as number;
    expect(done1).toBeGreaterThanOrEqual(1);
    const b = await go({ maxRounds: done1 + 2 });
    expect(b.runId).toBe(a.runId);
    expect(JSON.parse(readFileSync(join(runDir(b.runId), "state.json"), "utf8")).round).toBe(done1 + 2);
    const names = sh(origin, "ls-tree", "--name-only", `lab/${b.runId}`, "lab/history/").split("\n");
    expect(names).toContain(`lab/history/${done1 + 2}.md`);
    const c = await go({ newRun: true, maxRounds: 1 });
    expect(c.runId).not.toBe(a.runId);
    expect(c.runId).toMatch(/-2$/);
  });

  it("AC-8.5: resuming with a changed rubric hash refuses", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    await go({ maxRounds: 1 });
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 }, K: 2 }));
    const r = await outcome(go({ maxRounds: 2 }));
    expect(r.state).toBe("error");
    expect(r.reason).toMatch(/rubric/i);
  });

  it("AC-8.5: a stale lock (dead pid) with an unfinished run resumes; a live lock refuses", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const a = await go({ maxRounds: 1 });
    writeFileSync(join(lab, "lock"), String(spawnSync(process.execPath, ["-e", "0"]).pid));
    const b = await go({ maxRounds: 2 });
    expect(b.runId).toBe(a.runId);
    expect(b.state).toBe("stopped");
    writeFileSync(join(lab, "lock"), String(process.pid));
    const c = await outcome(go({ maxRounds: 3, pid: process.pid + 1 }));
    expect(c.state).toBe("error");
    expect(c.reason).toMatch(/lock|running|holder/i);
    expect(readFileSync(join(lab, "lock"), "utf8").trim()).toBe(String(process.pid)); // not stolen or released
  });
});

describe("AC-8.1 visibility via runLab", () => {
  it("AC-8.1: status, leaderboard, events and current are written", async () => {
    const r = await go({ maxRounds: 1 });
    const d = runDir(r.runId);
    const st = JSON.parse(readFileSync(join(d, "status.json"), "utf8"));
    for (const k of ["state", "run_id", "round", "step", "pid", "phase", "cost_so_far", "heartbeat", "last_error", "branch"]) expect(st, k).toHaveProperty(k);
    expect(st.run_id).toBe(r.runId);
    expect(st.state).toBe("stopped");
    expect(existsSync(join(lab, "lock"))).toBe(false);
    expect(readFileSync(join(lab, "current"), "utf8").trim()).toBe(r.runId);
    const rows = JSON.parse(readFileSync(join(d, "leaderboard.json"), "utf8")) as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThanOrEqual(3); // production + 2 candidates
    for (const k of ["round", "candidate", "quality", "gate", "phase", "best", "cost_usd"]) expect(rows[0], k).toHaveProperty(k);
    expect(rows.filter((x) => x.best).length).toBe(1);
    expect(readFileSync(join(d, "leaderboard.md"), "utf8")).toContain("| round |");
    const ev = jl(join(d, "events.jsonl"));
    expect(ev.every((e) => typeof e.ts === "string")).toBe(true);
    for (const a of ["builder", "critic"]) expect(ev.some((e) => e.agent === a && typeof e.cost_usd === "number"), a).toBe(true);
    expect(ev.filter((e) => e.step).length).toBeGreaterThanOrEqual(5);
  });
});

// ---- AC-8.5 / 8.6: lab CLI functions and promote ----------------------------------------------
type Runner = (cmd: string[], cwd: string) => Promise<{ ok: boolean; output: string }>;
const wait = async (cond: () => boolean, ms: number) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 50)); } };
const seedRun = (id: string, status: object, rows: object[] = []) => {
  mkdirSync(runDir(id), { recursive: true });
  writeFileSync(join(runDir(id), "status.json"), JSON.stringify({ state: "running", run_id: id, round: 2, step: "builder", pid: 1, phase: "A", cost_so_far: {}, heartbeat: "x", last_error: null, branch: `lab/${id}`, ...status }));
  writeFileSync(join(runDir(id), "leaderboard.json"), JSON.stringify(rows));
  writeFileSync(join(lab, "current"), id);
};
const row = (n: number, q: number, gate = "pass") => ({ round: 1, candidate: `cand-${n}`, quality: q, metrics: {}, critic_mean: 4, cost_usd: 0.1, gate, phase: "A", best: false });

describe("AC-8.6 lab status / stop / run", () => {
  it("AC-8.6: status --json parses to status + top 5 passing candidates by quality", async () => {
    seedRun("run-x-1", {}, [1, 2, 3, 4, 5, 6, 7].map((n) => row(n, n / 10)).concat(row(99, 0.99, "fail")));
    const { labStatus } = await load("lab/cli.ts");
    const j = JSON.parse(labStatus(lab, { json: true }));
    expect(j.status.run_id).toBe("run-x-1");
    expect(j.top5.map((r: { candidate: string }) => r.candidate)).toEqual(["cand-7", "cand-6", "cand-5", "cand-4", "cand-3"]);
    const text = labStatus(lab, { json: false });
    for (const s of ["run-x-1", "running", "builder", "cand-7"]) expect(text).toContain(s);
    expect(text).not.toContain("cand-99");
  });

  it("AC-8.6: stop with no running run returns stopped:false", async () => {
    const { labStop } = await load("lab/cli.ts");
    expect(await labStop(lab)).toEqual({ stopped: false });
    seedRun("run-x-2", { state: "done" });
    expect((await labStop(lab)).stopped).toBe(false);
  });

  it("AC-8.6: stop writes stop_request and SIGTERMs the lock pid", async () => {
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    const exited = new Promise<string | null>((r) => child.on("exit", (_c, sig) => r(sig)));
    try {
      seedRun("run-x-3", { pid: child.pid });
      writeFileSync(join(runDir("run-x-3"), "state.json"), JSON.stringify({ run_id: "run-x-3", stop_request: false }));
      writeFileSync(join(lab, "lock"), String(child.pid));
      const { labStop } = await load("lab/cli.ts");
      expect((await labStop(lab)).stopped).toBe(true);
      expect(JSON.parse(readFileSync(join(runDir("run-x-3"), "state.json"), "utf8")).stop_request).toBe(true);
      expect(await exited).toBe("SIGTERM");
    } finally { child.kill("SIGKILL"); }
  });

  it("AC-8.6: run without --foreground re-spawns itself detached with --foreground, logging to runs/<id>/lab.log", async () => {
    const calls: { cmd: string; args: string[]; opts: { detached?: boolean } }[] = [];
    const spawner = (cmd: string, args: string[], opts: { detached?: boolean }) => { calls.push({ cmd, args, opts }); return { pid: 4242, unref() {} }; };
    const { labRun } = await load("lab/cli.ts");
    const r = await labRun(["run", "--new", "--max-rounds", "3", "--max-hours", "2"], { ...process.env, LAB_DIR: lab, LAB_CHECKOUT: checkout }, spawner);
    expect(calls).toHaveLength(1);
    for (const a of ["run", "--foreground", "--new", "--max-rounds", "3", "--max-hours", "2"]) expect(calls[0].args).toContain(a);
    expect(calls[0].opts.detached).toBe(true);
    expect(r.pid).toBe(4242);
    expect(r.runId).toMatch(/^run-\d{4}-\d{2}-\d{2}-\d+$/);
    expect(existsSync(join(runDir(r.runId), "lab.log"))).toBe(true);
  });

  it("AC-8.6: run --foreground runs in-process (no re-spawn); a missing snapshot is reported", async () => {
    rmSync(join(lab, "snapshot"), { recursive: true });
    const spawner = () => { throw new Error("must not spawn"); };
    const { labRun } = await load("lab/cli.ts");
    await expect(labRun(["run", "--foreground"], { ...process.env, LAB_DIR: lab, LAB_CHECKOUT: checkout }, spawner)).rejects.toThrow(/lab snapshot first/);
  });
});

describe("AC-8.5 SIGTERM", () => {
  it("AC-8.5: SIGTERM on a foreground run ends with status stopped, lock released, process exited", async () => {
    const { spawn } = await import("node:child_process");
    const slow = f("slow-claude.mjs");
    writeFileSync(slow, `#!/usr/bin/env node\nimport { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(f("slow.started"))}, "1");\nsetTimeout(() => process.exit(1), 8000);\n`, { mode: 0o755 });
    const child = spawn(join(PW, "node_modules/.bin/tsx"), ["lab/cli.ts", "run", "--foreground"], {
      cwd: PW, stdio: "ignore",
      env: { ...clean(), LAB_DIR: lab, LAB_CHECKOUT: checkout, LAB_CLAUDE_BIN: slow, LAB_CLAUDE_CONFIG_DIR: f("cfg"), LAB_BACKOFF_MS: "20" },
    });
    const done = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
    try {
      await wait(() => existsSync(f("slow.started")), 20_000);
      child.kill("SIGTERM");
      await Promise.race([done, new Promise((_r, rej) => setTimeout(() => rej(new Error("did not exit after SIGTERM")), 20_000))]);
    } finally { child.kill("SIGKILL"); }
    const id = readFileSync(join(lab, "current"), "utf8").trim();
    expect(JSON.parse(readFileSync(join(runDir(id), "status.json"), "utf8")).state).toBe("stopped");
    expect(existsSync(join(lab, "lock"))).toBe(false);
  }, 60_000);
});

describe("AC-8.6 promote", () => {
  const fakeGh = () => { const calls: string[][] = []; const run: Runner = async (cmd) => { calls.push(cmd); return { ok: true, output: "https://example.test/pr/7\n" }; }; return { calls, run }; };

  it("AC-8.6: pushes lab/promote-<run>-<round> from origin/main with code only (no lab/history), opens a scrubbed PR, never lands or forces", async () => {
    reply([cand("code tweak", true)]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: "src/lib/planner/probe.ts=export const x = 1;\n" });
    // Plant a denylisted term in the pushed history so the PR body must be scrubbed.
    const hist = join(wt(r.runId), "lab/history/1.md");
    writeFileSync(hist, `${readFileSync(hist, "utf8")}\nLeaked ${T.mail} and ${T.title} 1\n`);
    sh(wt(r.runId), "add", "-A"); sh(wt(r.runId), "commit", "-m", "plant"); sh(wt(r.runId), "push", "origin", "HEAD");
    const gh = fakeGh();
    const { promote } = await load("lab/promote.ts");
    const out = await promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh: gh.run });
    const branch = `lab/promote-${r.runId}-1`;
    expect(out).toEqual({ branch, url: "https://example.test/pr/7" });
    const changed = sh(origin, "diff", "--name-only", `main...${branch}`).split("\n").filter(Boolean);
    expect(changed).toContain("src/lib/planner/probe.ts");
    expect(changed.filter((x) => x.startsWith("lab/history/") || x === "BEST.md")).toEqual([]);
    expect(sh(origin, "merge-base", "main", branch)).toBe(sh(origin, "rev-parse", "main"));
    expect(gh.calls.some((c) => c.includes("pr") && c.includes("create"))).toBe(true);
    const body = JSON.stringify(gh.calls).toLowerCase();
    for (const s of [T.mail, T.title, T.user]) expect(body, s).not.toContain(s.toLowerCase());
    expect(gh.calls.some((c) => c.includes("merge"))).toBe(false);
    expect(gh.calls.flat().some((a) => /^(--force|-f)$/.test(a))).toBe(false);
  });
});

describe("review fixes", () => {
  it("promote commits as plan-lab and builds its denylist with the base-tree rule", async () => {
    reply([cand("code tweak", true)]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: "src/lib/planner/probe.ts=export const x = 1;\n" });
    const gh = async () => ({ ok: true, output: "https://example.test/pr/8\n" });
    const scrub = await import(/* @vite-ignore */ join(PW, "lab/scrub.ts"));
    const spy = vi.spyOn(scrub, "buildDenylist");
    const { promote } = await load("lab/promote.ts");
    await promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh });
    const branch = `lab/promote-${r.runId}-1`;
    expect(spy.mock.calls.some((c) => (c[1] as { base?: unknown } | undefined)?.base)).toBe(true);
    expect(sh(origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>", branch)).toBe("plan-lab <plan-lab@localhost>|plan-lab <plan-lab@localhost>");
  });

  it("promote throws when the scrub rejected code, instead of silently dropping it", async () => {
    reply([cand("code tweak", true)]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: "src/lib/planner/probe.ts=export const x = 1;\n" });
    const w = wt(r.runId);
    writeFileSync(join(w, "src/lib/planner/probe.ts"), `export const x = "${T.title}";\n`);
    sh(w, "add", "-A"); sh(w, "commit", "--amend", "--no-edit"); sh(w, "push", "-f", "origin", "HEAD");
    const { promote } = await load("lab/promote.ts");
    const gh = async () => ({ ok: true, output: "https://example.test/pr/9\n" });
    await expect(promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh })).rejects.toThrow(/personal data/);
  });

  it("stop does not signal a lock pid that the run status does not vouch for", async () => {
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    try {
      const { labStop } = await load("lab/cli.ts");
      writeFileSync(join(lab, "lock"), String(child.pid));
      seedRun("run-x-4", { pid: child.pid! + 1 });
      expect((await labStop(lab)).stopped).toBe(false);
      seedRun("run-x-5", { pid: child.pid, heartbeat: new Date(Date.now() - 3_600_000).toISOString() });
      expect((await labStop(lab)).stopped).toBe(false);
      expect(child.exitCode).toBe(null);
      expect(child.signalCode).toBe(null);
    } finally { child.kill("SIGKILL"); }
  });

  it("resume reverts leftovers a killed run left in the worktree", async () => {
    const r = await go({ maxRounds: 1 });
    const w = wt(r.runId);
    writeFileSync(join(w, "lab/history/BEST.md"), "half written\n");
    writeFileSync(join(w, "stray.txt"), "x\n");
    await go({ maxRounds: 1 }); // resumes the unfinished run; the round limit ends it at once
    expect(existsSync(join(w, "stray.txt"))).toBe(false);
    expect(readFileSync(join(w, "lab/history/BEST.md"), "utf8")).not.toBe("half written\n");
  });
});

// ---- defects D1..D5 (red phase) ------------------------------------------------------------------
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === ".git" || e.name === "node_modules" ? [] : e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const HEX = /^[0-9a-f]{40}$/;

describe("lab loop defects", () => {
  it("D1: abort during the held-out step leaves state and leaderboard at the last committed round; resume has no duplicate rows and a real best commit", async () => {
    const ac = new AbortController();
    const h = harnessFor();
    const a = await go({ signal: ac.signal, harness: async (d: string, s: { id: string; now: string; set?: string }[]) => { if (s.length && s.every((x) => x.set === "heldout")) ac.abort(); return h(d, s); } });
    expect(a.reason).toBe("aborted");
    const st1 = JSON.parse(readFileSync(join(runDir(a.runId), "state.json"), "utf8"));
    expect(st1.round).toBe(0);
    if (st1.best) expect(st1.best.commit).toMatch(HEX);
    expect(st1.best).toBeNull();
    const lb = join(runDir(a.runId), "leaderboard.json");
    expect(existsSync(lb) ? (JSON.parse(readFileSync(lb, "utf8")) as unknown[]).length : 0).toBe(0);
    const b = await go({ maxRounds: 1 });
    expect(b.runId).toBe(a.runId);
    const rows = JSON.parse(readFileSync(lb, "utf8")) as { round: number; candidate: string }[];
    const keys = rows.map((r) => `${r.round}|${r.candidate}`);
    expect(new Set(keys).size).toBe(keys.length);
    const st2 = JSON.parse(readFileSync(join(runDir(b.runId), "state.json"), "utf8"));
    expect(st2.best.commit).toMatch(HEX);
    expect(() => sh(origin, "cat-file", "-e", st2.best.commit)).not.toThrow();
  });

  it("D2: nothing in the worktree (incl. lab/history) names held-out scenarios or results; held-out outcomes live only in LAB_DIR/runs", async () => {
    const r = await go({ maxRounds: 1 });
    const { loadScenarios } = await load("lab/scenarios.ts");
    const held = ((await loadScenarios()) as { id: string; set: string }[]).filter((s) => s.set === "heldout");
    expect(held.length).toBeGreaterThan(0);
    for (const file of walk(wt(r.runId))) {
      const t = readFileSync(file, "utf8");
      for (const s of held) expect(t, file).not.toContain(s.id);
      expect(t, file).not.toMatch(/held-?out/i);
    }
    const res = readFileSync(join(runDir(r.runId), "rounds/1/results.json"), "utf8");
    for (const s of held) expect(res).toContain(s.id);
  });

  const D3 = async () => {
    const instr = "src/lib/agent/instructions/probe-instr.md";
    reply([{ ...cand("code tweak", true), placement: { floorMin: 4321 }, prompt_changes: [{ file: instr, note: "n" }] }]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: `src/lib/planner/probe.ts=export const x = 1;\n\u0001${instr}=# probe\n` });
    return { r, instr };
  };
  const addRound2 = (id: string) => {
    const w = wt(id);
    mkdirSync(join(w, "lab/history"), { recursive: true });
    writeFileSync(join(w, "lab/history/2.md"), "# Round 2\n");
    writeFileSync(join(w, "src/lib/planner/probe2.ts"), "export const y = 2;\n");
    sh(w, "add", "-A"); sh(w, "commit", "-m", `lab ${id} round 2: manual`); sh(w, "push", "origin", "HEAD");
  };
  const fakePr = () => { const calls: string[][] = []; return { calls, run: async (cmd: string[]) => { calls.push(cmd); return { ok: true, output: "https://example.test/pr/7\n" }; } }; };

  it("D3: promoting round 2 carries round 1's kept code too, plus placement/stages/limits in PR body and lab/promoted json", async () => {
    const { r, instr } = await D3();
    addRound2(r.runId);
    const pr = fakePr();
    const { promote } = await load("lab/promote.ts");
    const out = await promote({ checkout, labDir: lab, runId: r.runId, round: 2, gh: pr.run });
    const base = sh(origin, "merge-base", `lab/${r.runId}`, "main");
    const changed = sh(origin, "diff", "--name-only", base, out.branch).split("\n").filter(Boolean).filter((x) => !x.startsWith("lab/history/"));
    expect(changed).toContain("src/lib/planner/probe2.ts");
    expect(changed).toContain("src/lib/planner/probe.ts"); // round 1 code
    expect(changed).toContain(instr);
    const body = pr.calls.flat().join("\n");
    for (const s of ["4321", "extractor", "placement", "stages"]) expect(body, s).toContain(s);
    const pj = JSON.parse(sh(origin, "show", `${out.branch}:lab/promoted/${r.runId}-2.json`));
    for (const k of ["placement", "stages", "limits"]) expect(pj, k).toHaveProperty(k);
  });

  it("D3: a config-only winner (no code change) still creates a PR with the promoted json", async () => {
    reply([{ ...cand("config only"), placement: { floorMin: 4321 } }]);
    const r = await go({ maxRounds: 1 });
    const pr = fakePr();
    const { promote } = await load("lab/promote.ts");
    const out = await promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh: pr.run });
    expect(pr.calls.some((c) => c.includes("create"))).toBe(true);
    expect(JSON.parse(sh(origin, "show", `${out.branch}:lab/promoted/${r.runId}-1.json`))).toHaveProperty("placement");
  });

  it("D4: detached lab run refuses to spawn while another run holds the lock, naming the holder pid", async () => {
    writeFileSync(join(lab, "lock"), String(process.pid));
    let spawned = 0;
    const spawner = () => { spawned++; return { pid: 1, unref() {} }; };
    const { labRun } = await load("lab/cli.ts");
    await expect(labRun(["run"], { ...process.env, LAB_DIR: lab, LAB_CHECKOUT: checkout }, spawner)).rejects.toThrow(new RegExp(String(process.pid)));
    expect(spawned).toBe(0);
  });

  it("D5: BEST.md lives at lab/history/BEST.md, not the worktree root", async () => {
    const r = await go({ maxRounds: 1 });
    expect(existsSync(join(wt(r.runId), "BEST.md"))).toBe(false);
    expect(files(log(r.runId)[0])).toContain("lab/history/BEST.md");
    expect(files(log(r.runId)[0])).not.toContain("BEST.md");
  });

  it("D5: when the scrubber alters BEST.md an event best-redacted or best-stale is recorded", async () => {
    reply([cand(`Tighten gaps near ${T.title} SENTINELR`)]);
    const r = await go({ maxRounds: 1 });
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).toMatch(/best-redacted|best-stale/);
  });
});

describe("review blockers", () => {
  it("promote ignores a builder prompt file that escapes the instructions dir", async () => {
    const instr = "src/lib/agent/instructions/probe-instr.md";
    reply([{ ...cand("code tweak", true), prompt_changes: [{ file: instr, note: "n" }] }]);
    const r = await go({ maxRounds: 1 }, { FAKE_BUILDER_TOUCH: `src/lib/planner/probe.ts=export const x = 1;\n\u0001${instr}=# probe\n` });
    const pf = join(runDir(r.runId), "rounds/1/proposals.json");
    const props = JSON.parse(readFileSync(pf, "utf8")) as { candidate: { id: string }; promptChanges: { file: string }[] }[];
    for (const p of props) p.promptChanges = [{ file: "../escape.txt" }];
    writeFileSync(pf, JSON.stringify(props));
    const win = (JSON.parse(readFileSync(join(runDir(r.runId), "rounds/1/summary.json"), "utf8")) as { winner: string }).winner;
    writeFileSync(join(runDir(r.runId), "work/1", win, "escape.txt"), "stolen\n");
    const { promote } = await load("lab/promote.ts");
    await promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh: async () => ({ ok: true, output: "u\n" }) });
    const changed = sh(origin, "diff", "--name-only", `main...lab/promote-${r.runId}-1`).split("\n");
    expect(changed.filter((x) => x.includes("escape.txt"))).toEqual([]);
  });

  it("resume drops leaderboard rows from a round the state never recorded", async () => {
    const r = await go({ maxRounds: 1 });
    const lb = join(runDir(r.runId), "leaderboard.json");
    const rows = JSON.parse(readFileSync(lb, "utf8")) as object[];
    writeFileSync(lb, JSON.stringify([...rows, { ...row(1, 0.5), round: 2, candidate: "stale-x" }]));
    await go({ maxRounds: 2 });
    const after = JSON.parse(readFileSync(lb, "utf8")) as { candidate: string }[];
    expect(after.some((x) => x.candidate === "stale-x")).toBe(false);
  });
});

describe("scrub-blocked rounds are not progress", () => {
  afterEach(() => { vi.doUnmock(join(PW, "lab/scrub.ts")); vi.resetModules(); });

  it("two scrub-blocked rounds leave the run not done, reliableStreak 0 and tuning unchanged", async () => {
    vi.resetModules();
    vi.doMock(join(PW, "lab/scrub.ts"), async (orig) => ({ ...(await orig<object>()), scrubStaged: () => ({ clean: false, redacted: [], rejectedCode: [] }) }));
    const r = await go({ maxRounds: 2 });
    expect(r.state).not.toBe("done");
    const st = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8"));
    expect(st.round).toBe(2);
    expect(st.reliableStreak).toBe(0);
    expect(st.tuning ?? []).toEqual([]);
    // Rollback must be complete: optional keys a winner would have set must be absent again.
    expect(st.parent).toBeUndefined();
    expect(st.anchor).toBeUndefined();
    expect(st.best).toBeNull();
    expect(st.phase).toEqual((await load("lab/phases.ts")).initialPhaseState());
  }, 30_000);
});

describe("promote winner fallback", () => {
  const gh = async () => ({ ok: true, output: "https://example.test/pr/1\n" });

  it("summary.json with winner:null errors 'round <n> had no winner' instead of using state.json's best", async () => {
    reply([{ ...cand("config only"), placement: { floorMin: 4321 } }]);
    const r = await go({ maxRounds: 1 });
    const sj = join(runDir(r.runId), "rounds/1/summary.json");
    writeFileSync(sj, JSON.stringify({ ...JSON.parse(readFileSync(sj, "utf8")), winner: null }));
    const { promote } = await load("lab/promote.ts");
    await expect(promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh })).rejects.toThrow(/round 1 had no winner/);
  });

  it("a missing summary.json still falls back to state.json's best", async () => {
    reply([{ ...cand("config only"), placement: { floorMin: 4321 } }]);
    const r = await go({ maxRounds: 1 });
    rmSync(join(runDir(r.runId), "rounds/1/summary.json"));
    const { promote } = await load("lab/promote.ts");
    const out = await promote({ checkout, labDir: lab, runId: r.runId, round: 1, gh });
    expect(sh(origin, "show", `${out.branch}:lab/promoted/${r.runId}-1.json`)).toContain("placement");
  });
});

describe("BUG1 degraded candidates", () => {
  it("BUG1: an 'extractor unavailable' warning on a candidate records a redacted stage-failed event and marks it degraded", async () => {
    const inner = harnessFor();
    const harness = async (dir: string, scs: { id: string; now: string; set?: string }[]) => {
      const id = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id;
      const rs = await inner(dir, scs);
      return id === "production" ? rs : rs.map((r) => ({ ...r, warnings: [`extractor unavailable (spawn failed near ${T.title}); used rule-based classification`] }));
    };
    const r = await go({ maxRounds: 1, harness });
    const evs = jl(join(runDir(r.runId), "events.jsonl")).filter((e) => e.event === "stage-failed");
    expect(evs.length).toBeGreaterThan(0);
    expect(evs[0]).toMatchObject({ stage: "extractor" });
    expect(String(evs[0].error)).not.toContain(T.title);
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as { candidate: string; gate: string; quality: number }[];
    const cands = rows.filter((x) => x.candidate !== "production");
    expect(cands.length).toBeGreaterThan(0);
    for (const x of cands) { expect(x.gate).toBe("degraded"); expect(x.quality).toBe(0); }
  }, 30_000);
});

describe("BUG5 scrub-blocked round resets the streak", () => {
  afterEach(() => { vi.doUnmock(join(PW, "lab/scrub.ts")); vi.resetModules(); });
  it("BUG5: a reliable bar-met round then a scrub-blocked round leaves reliableStreak 0", async () => {
    vi.resetModules();
    let calls = 0;
    vi.doMock(join(PW, "lab/scrub.ts"), async (orig) => ({ ...(await orig<object>()), scrubStaged: () => (++calls === 1 ? { clean: true, redacted: [], rejectedCode: [] } : { clean: false, redacted: [], rejectedCode: [] }) }));
    const r = await go({ maxRounds: 2 });
    const st = JSON.parse(readFileSync(join(runDir(r.runId), "state.json"), "utf8"));
    expect(st.round).toBe(2);
    expect(st.reliableStreak).toBe(0);
  }, 30_000);
});

describe("STRESS critic-suggested stress scenarios", () => {
  const SENT = "STRESSSENTINEL";
  const sug = (now?: string) => ({ description: `${SENT} ${now ?? "none"}`, ...(now ? { now } : {}), change: "add a stress day" });
  /** Scenario ids and nows the snapshot yields without a run (built into a scratch dir), so one run can start from round 1. */
  const preScenarios = async () => (await (await load("lab/scenarios.ts")).buildScenarios({ snapshotDb: join(lab, "snapshot", "planner.db"), outDir: f("pre-scn") })) as { id: string; now: string }[];
  const nows = (n: number, from = 17) => Array.from({ length: n }, (_, i) => `2026-11-${from + i}T10:00:00Z`);
  const idx = () => (JSON.parse(readFileSync(join(lab, "scenarios/index.json"), "utf8")) as { scenarios: { id: string; now: string; kind: string; set: string }[] }).scenarios;
  const stressOf = () => idx().filter((s) => s.kind === "stress");
  const withStress = (list: object[]) => { writeFileSync(f("stress.json"), JSON.stringify(list)); return { FAKE_CRITIC_STRESS: f("stress.json") }; };
  /** Records the scenarios each tuning harness call (production anchor, never held-out) was asked to run, by call order. */
  const rec = (o: Parameters<typeof harnessFor>[0] = {}) => {
    const calls: string[][] = [];
    const inner = harnessFor(o);
    return { calls, harness: async (dir: string, sc: { id: string; now: string; set?: string }[]) => { calls.push(sc.map((s) => s.id)); return inner(dir, sc); } };
  };
  const events = (id: string) => jl(join(runDir(id), "events.jsonl"));

  it("STRESS-1: an accepted suggestion is absent from round 1 tuning, present from round 2, and indexed as tuning stress", async () => {
    const before = new Set((await preScenarios()).map((s) => s.id));
    const { calls, harness } = rec();
    // Accepted at the end of round 1, so round 2 (and 3) must run the stress scenario; one run, no resume.
    const r = await go({ maxRounds: 3, harness }, withStress([sug("2026-11-17T10:00:00Z")]));
    const st = stressOf();
    expect(st.length).toBe(1);
    expect(before.has(st[0].id)).toBe(false);
    expect(st[0]).toMatchObject({ now: "2026-11-17T10:00:00.000Z".replace(".000", ""), kind: "stress", set: "tuning" });
    expect(events(r.runId).some((e) => e.event === "stress-accepted" && e.id === st[0].id)).toBe(true);
    // Calls with the full tuning list: first of each round is the production anchor.
    const withStressId = calls.filter((c) => c.includes(st[0].id) && c.length > 1);
    expect(withStressId.length).toBeGreaterThan(0);
    // Round 1 tuning calls only: the single-scenario acceptance trial that follows round 1 is not tuning.
    const firstRoundCalls = calls.slice(0, calls.findIndex((c) => c.includes(st[0].id) && c.length > 1)).filter((c) => c.length > 1);
    expect(firstRoundCalls.length).toBeGreaterThan(0);
    for (const c of firstRoundCalls) expect(c).not.toContain(st[0].id);
  }, 30_000);

  it("STRESS-2: a gate-failing suggestion is rejected, not indexed, not in round 2, and not retried", async () => {
    const { calls, harness } = rec({ failScenario: /^stress-/ });
    const r = await go({ maxRounds: 3, harness }, withStress([sug("2026-11-17T10:00:00Z")]));
    const ev = events(r.runId);
    const rej = ev.filter((e) => e.event === "stress-rejected");
    expect(rej.length).toBe(1);
    expect(stressOf().length).toBe(0);
    expect(existsSync(join(lab, "scenarios", rej[0].id))).toBe(false);
    // Harness was asked for the stress scenario exactly once (the acceptance trial), never in a later round's tuning set.
    expect(calls.filter((c) => c.some((id) => id.startsWith("stress-"))).length).toBe(1);
    expect(ev.filter((e) => e.event === "stress-accepted").length).toBe(0);
  }, 30_000);

  it("STRESS-3: missing, out-of-window and duplicate-of-existing now are skipped", async () => {
    const existing = (await preScenarios())[0].now;
    const r = await go({ maxRounds: 1 }, withStress([sug(), sug("2027-03-01T10:00:00Z"), sug("2026-10-01T10:00:00Z"), sug("not a date"), sug(existing)]));
    const sk = events(r.runId).filter((e) => e.event === "stress-skipped");
    expect(sk.length).toBeGreaterThanOrEqual(5);
    for (const e of sk) expect(typeof e.reason).toBe("string");
    expect(stressOf().length).toBe(0);
  });

  it("STRESS-4: at most 2 accepted per round and 6 per run", async () => {
    const r1 = await go({ maxRounds: 1 }, withStress(nows(5).map(sug)));
    expect(stressOf().length).toBe(2);
    expect(events(r1.runId).filter((e) => e.event === "stress-accepted").length).toBe(2);
    rmSync(join(lab, "scenarios"), { recursive: true });
    await go({ maxRounds: 4 }, withStress(nows(8).map(sug)));
    expect(stressOf().length).toBe(6);
  }, 60_000);

  it("STRESS-5: held-out scenarios are unchanged and no stress scenario is held-out", async () => {
    await go({ maxRounds: 1 });
    const held = (s: { id: string; set: string }[]) => s.filter((x) => x.set === "heldout").map((x) => `${x.id}:${x.set}`).sort();
    const before = held(idx());
    expect(before.length).toBeGreaterThan(0);
    rmSync(join(lab, "scenarios"), { recursive: true });
    await go({ maxRounds: 2 }, withStress(nows(3).map(sug)));
    expect(stressOf().length).toBeGreaterThan(0);
    expect(held(idx())).toEqual(before);
    for (const s of stressOf()) expect(s.set).toBe("tuning");
  }, 30_000);

  it("STRESS-6: the description is only in rounds/1/stress.json, never in events.jsonl or git", async () => {
    const r = await go({ maxRounds: 2 }, withStress([sug("2026-11-17T10:00:00Z")]));
    expect(readFileSync(join(runDir(r.runId), "rounds/1/stress.json"), "utf8")).toContain(SENT);
    expect(readFileSync(join(runDir(r.runId), "events.jsonl"), "utf8")).not.toContain(SENT);
    expect(allDiff(r.runId)).not.toContain(SENT);
  });
});

// Interface guess: Harness gets a third argument { worktree } naming the cwd the run must use for that call.
type Ctx = { worktree: string };
describe("AC-1 anchor purity", () => {
  const PROBE = "src/lib/planner/probe.ts";
  const touch = { FAKE_BUILDER_TOUCH: `${PROBE}=export const x = 1;\n` };
  const SENT = "ANCHORSTRESS";
  const rec = () => {
    const calls: { id: string; worktree: string; edited: boolean; sets: string[] }[] = [];
    const inner = harnessFor();
    const harness = async (dir: string, sc: { id: string; now: string; set?: string }[], ctx: Ctx) => {
      const id = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id;
      calls.push({ id, worktree: ctx?.worktree, edited: !!ctx && existsSync(join(ctx.worktree, PROBE)), sets: sc.map((s) => s.set ?? "") });
      return inner(dir, sc);
    };
    return { calls, harness };
  };

  it("AC-1: the production anchor (tuning and stress runs) never runs in a cwd holding builder edits; candidates run from the run worktree", async () => {
    reply([cand("code tweak", true), cand("config only")]);
    const { calls, harness } = rec();
    writeFileSync(f("stress.json"), JSON.stringify([{ description: `${SENT}`, now: "2026-11-17T10:00:00Z", change: "x" }]));
    const r = await go({ maxRounds: 1, harness }, { ...touch, FAKE_CRITIC_STRESS: f("stress.json") });
    const anchor = calls.filter((c) => c.id === "production");
    expect(anchor.length).toBeGreaterThanOrEqual(2); // tuning run + stress acceptance trial
    for (const c of anchor) {
      expect(c.worktree).toBe(join(lab, "worktrees", `${r.runId}-anchor`));
      expect(c.worktree).not.toBe(wt(r.runId));
      expect(c.edited).toBe(false);
    }
    const cands = calls.filter((c) => c.id !== "production");
    expect(cands.length).toBeGreaterThan(0);
    for (const c of cands) expect(c.worktree).toBe(wt(r.runId));
    expect(cands.some((c) => c.edited)).toBe(true); // the builder's edit really was visible to candidates
  }, 30_000);

  it("AC-1: the anchor worktree is a registered git worktree at the run base commit and is reused on resume", async () => {
    const { harness } = rec();
    const base = sh(checkout, "rev-parse", "HEAD");
    const r = await go({ maxRounds: 1, harness });
    const aw = join(lab, "worktrees", `${r.runId}-anchor`);
    expect(existsSync(aw)).toBe(true);
    expect(sh(aw, "rev-parse", "HEAD")).toBe(base);
    expect(sh(checkout, "worktree", "list", "--porcelain")).toContain(aw);
    writeFileSync(join(aw, "marker.txt"), "keep");
    const r2 = await go({ maxRounds: 2, harness });
    expect(r2.runId).toBe(r.runId);
    expect(readFileSync(join(aw, "marker.txt"), "utf8")).toBe("keep"); // reused, not recreated
    expect(sh(aw, "rev-parse", "HEAD")).toBe(base);
  }, 30_000);
});

describe("AC-2 cli numeric limits", () => {
  const env = () => ({ ...process.env, LAB_DIR: lab, LAB_CHECKOUT: checkout });
  const spawner = () => { throw new Error("must not spawn"); };
  const bad: [string, string[]][] = [
    ["max-rounds 0", ["--max-rounds", "0"]], ["max-rounds negative", ["--max-rounds", "-1"]], ["max-rounds NaN", ["--max-rounds", "abc"]],
    ["max-rounds fractional", ["--max-rounds", "1.5"]], ["max-hours 0", ["--max-hours", "0"]], ["max-hours negative", ["--max-hours", "-2"]], ["max-hours NaN", ["--max-hours", "abc"]],
  ];
  for (const [name, args] of bad) {
    it(`AC-2: labRun rejects ${name} naming the flag, before anything is spawned`, async () => {
      const { labRun } = await load("lab/cli.ts");
      await expect(labRun(["run", ...args], env(), spawner)).rejects.toThrow(new RegExp(args[0]));
      await expect(labRun(["run", "--foreground", ...args], env(), spawner)).rejects.toThrow(new RegExp(args[0]));
    });
  }

  it("AC-2: labRun still accepts a positive integer rounds and fractional hours", async () => {
    const { labRun } = await load("lab/cli.ts");
    const r = await labRun(["run", "--new", "--max-rounds", "2", "--max-hours", "0.5"], env(), () => ({ pid: 1, unref() {} }));
    expect(r.pid).toBe(1);
  });

  it("AC-2: the CLI exits non-zero with a clear message for --max-rounds 0", () => {
    const r = spawnSync(join(PW, "node_modules/.bin/tsx"), ["lab/cli.ts", "run", "--foreground", "--max-rounds", "0"], { cwd: PW, encoding: "utf8", env: { ...clean(), LAB_DIR: lab, LAB_CHECKOUT: checkout, LAB_CLAUDE_CONFIG_DIR: f("cfg") }, timeout: 30_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/max-rounds/);
  }, 40_000);
});

describe("AC-3 churn against the current best plan", () => {
  // Calendar start shifts by a per-(candidate, scenario) hash, so plans differ between candidates and the anchor.
  const h = (s: string) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const shifting = async (dir: string, sc: { id: string; now: string; set?: string }[]) => {
    const id = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id;
    const rs = (await harnessFor()(dir, sc)) as { scenario: string; calendar: { start: string; end: string }[] }[];
    for (const r of rs) for (const c of r.calendar) { const sh = (h(id + r.scenario) % 3) * 3600_000; c.start = new Date(Date.parse(c.start) + sh).toISOString(); c.end = new Date(Date.parse(c.end) + sh).toISOString(); }
    return rs;
  };
  // Interface guess: the leaderboard row's metrics carry churn (mean over tuning scenarios; null when no previous plan).
  type Row = { round: number; candidate: string; metrics: { churn?: number | null } };

  it("AC-3: leaderboard churn for candidates is a number that varies, not a constant, across rounds and candidates", async () => {
    const r = await go({ maxRounds: 2, harness: shifting });
    const rows = (JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as Row[]).filter((x) => x.candidate !== "production" && x.metrics && "score" in x.metrics);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const ch = rows.map((x) => x.metrics.churn);
    for (const c of ch) { expect(typeof c).toBe("number"); expect(c as number).toBeGreaterThanOrEqual(0); expect(c as number).toBeLessThanOrEqual(1); }
    expect(new Set(ch).size).toBeGreaterThan(1);
    expect(ch.some((c) => (c as number) > 0 && (c as number) < 1)).toBe(true); // fractional: some scenarios moved, some did not
  }, 30_000);

  it("AC-3: an identical plan to the previous best has churn 0 in round 1 (anchor is the previous plan)", async () => {
    const r = await go({ maxRounds: 1 }); // harnessFor() gives every candidate the anchor's calendar
    const rows = JSON.parse(readFileSync(join(runDir(r.runId), "leaderboard.json"), "utf8")) as Row[];
    for (const x of rows.filter((y) => y.candidate !== "production" && y.metrics && "score" in y.metrics)) expect(x.metrics.churn).toBe(0);
  }, 30_000);
});
