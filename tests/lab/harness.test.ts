// RED tests for the lab scenarios / candidate / harness (AC-4.x). Fake data and fake CLI only.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encrypt } from "@/lib/crypto";
import { migrate, openDb } from "@/lib/db";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const FX = fileURLToPath(new URL("../fixtures/planner/", import.meta.url));
const FAKE_CLAUDE = join(FX, "fake-claude.mjs");
const FAKE_DOCKER = fileURLToPath(new URL("./fixtures/fake-docker.mjs", import.meta.url));
const FETCH_SPY = fileURLToPath(new URL("./fixtures/fetch-spy.mjs", import.meta.url));
const PLAN_EMPTY = fileURLToPath(new URL("./fixtures/plan-empty.json", import.meta.url));
const TZ = "America/New_York";
const ENV_KEYS = ["LAB_DIR", "LAB_USER_EMAIL", "LAB_DOCKER", "FAKE_DOCKER_LOG", "PLANNER_CLAUDE_BIN", "FAKE_CLAUDE_CALLS_FILE", "FAKE_CLAUDE_FIXTURE", "FAKE_CLAUDE_FIXTURE_EXTRACTOR", "FAKE_CLAUDE_FIXTURE_REVIEWER", "FAKE_CLAUDE_MODE", "FAKE_CLAUDE_PID_FILE", "FETCH_SPY_LOG", "TOKEN_ENCRYPTION_KEY"];

let saved: Record<string, string | undefined>;
let tmp: string;
let labDir: string;

// Dynamic imports so a missing module fails the test, not the file.
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const local = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { wd: p.weekday, h: Number(p.hour), m: Number(p.minute) };
};

/** Seeds one user; the data spans several weeks around Sunday 2026-11-15, with a heavy deadline week and (optionally) a break. */
function seed(path: string, opts: { brk?: boolean } = {}) {
  const db = openDb(path);
  migrate(db);
  db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "sub-u1", "dana.test@example.com", "Dana");
  db.prepare("INSERT INTO user_settings (user_id, timezone) VALUES (?,?)").run("u1", TZ);
  // A usable Google planner host: a real (non-dry) run would call the Google API for it.
  db.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, access_token_enc, refresh_token_enc, expires_at) VALUES (?,?,?,?,?,?,?)").run("la1", "u1", "google", "g-1", encrypt("tok"), encrypt("ref"), "2099-01-01T00:00:00Z");
  db.prepare("INSERT INTO goals (id, user_id, kind, title) VALUES (?,?,?,?)").run("g1", "u1", "other", "Study");
  // Light weeks: one todo each; heavy week of 2026-11-30: many deadlines.
  const due = (d: string, i: number) => db.prepare("INSERT INTO todos (id, user_id, title, due_at, estimate_min) VALUES (?,?,?,?,?)").run(`t-${d}-${i}`, "u1", `Task ${d} ${i}`, `${d}T17:00:00Z`, 60);
  for (const d of ["2026-11-10", "2026-11-17", "2026-12-08"]) due(d, 0);
  for (const d of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]) for (let i = 0; i < 4; i++) due(d, i);
  for (let w = 0; w < 4; w++) {
    const day = `2026-11-${String(9 + w * 7).padStart(2, "0")}`;
    db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES (?,?,?,?,?,?,?)').run(`ev${w}`, "u1", "google", `x${w}`, `Lecture ${w}`, `${day}T15:00:00Z`, `${day}T16:00:00Z`);
  }
  db.prepare("INSERT INTO academic_periods (id, user_id, kind, title, \"start\", \"end\") VALUES (?,?,?,?,?,?)").run("ap1", "u1", "term", "Fall term", "2026-08-25", "2026-12-15");
  if (opts.brk) db.prepare("INSERT INTO academic_periods (id, user_id, kind, title, \"start\", \"end\") VALUES (?,?,?,?,?,?)").run("ap2", "u1", "break", "Thanksgiving break", "2026-11-23", "2026-11-29");
  // Planner output that scenarios must clear (and one user-made session they must keep).
  const ps = db.prepare('INSERT INTO planned_sessions (id, user_id, title, "start", "end", source) VALUES (?,?,?,?,?,?)');
  ps.run("ps-agent", "u1", "Agent block", "2026-11-16T15:00:00Z", "2026-11-16T16:00:00Z", "agent");
  ps.run("ps-det", "u1", "Det block", "2026-11-17T15:00:00Z", "2026-11-17T16:00:00Z", "deterministic");
  ps.run("ps-user", "u1", "My block", "2026-11-18T15:00:00Z", "2026-11-18T16:00:00Z", "user");
  db.prepare("INSERT INTO planner_state (id, user_id, snapshot, last_run_at, last_weekly_week) VALUES (?,?,?,?,?)").run("pst", "u1", '{"hash":"x"}', "2026-11-08T23:30:00Z", "2026-11-09");
  db.prepare("INSERT INTO plan_notes (id, user_id, ref, kind, note) VALUES (?,?,?,?,?)").run("pn1", "u1", "r", "triage", "old note");
  db.prepare("INSERT INTO questions (id, user_id, kind, ref_type, ref_id, prompt, status) VALUES (?,?,?,?,?,?,?)").run("q-open", "u1", "other", "todo", "t-2026-11-10-0", "Old question?", "open");
  db.prepare("INSERT INTO questions (id, user_id, kind, ref_type, ref_id, prompt, status) VALUES (?,?,?,?,?,?,?)").run("q-ans", "u1", "other", "todo", "t-2026-11-10-0", "Done question?", "answered");
  db.close();
}

type Sc = { id: string; kind: string; set: string; now: string };
type Cal = { title: string; start: string; end: string };
type Res = { scenario: string; status: string; calendar: Cal[]; validation: unknown[]; questions: unknown[]; warnings: unknown[]; wall_ms: number; usage: Record<string, Record<string, unknown>> };
const build = async (snap: string, outDir = join(tmp, "scen")) => {
  const { buildScenarios } = await load("lab/scenarios.ts");
  await buildScenarios({ snapshotDb: snap, outDir });
  return outDir;
};
const index = (dir: string) => JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as { rule: string; scenarios: Sc[] };

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  tmp = mkdtempSync(join(tmpdir(), "harness-test-"));
  labDir = join(tmp, "lab");
  mkdirSync(labDir);
  process.env.LAB_DIR = labDir;
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});
afterEach(() => {
  for (const k of ENV_KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tmp, { recursive: true, force: true });
});

describe("lab scenarios", () => {
  it("AC-4.1: builds weekly, midweek, deadline and holiday scenarios at the right local times", async () => {
    const snap = join(tmp, "snap.db");
    seed(snap, { brk: true });
    const dir = await build(snap);
    const { scenarios } = index(dir);
    const by = (k: string) => scenarios.filter((s) => s.kind === k);
    for (const k of ["weekly", "midweek", "deadline", "holiday"]) expect(by(k).length, k).toBeGreaterThan(0);
    for (const s of by("weekly")) expect(local(s.now)).toEqual({ wd: "Sunday", h: 18, m: 30 });
    for (const s of by("midweek")) {
      const l = local(s.now);
      expect(l.wd).toBe("Wednesday");
      expect(l.h).toBeLessThan(12);
    }
    // Heaviest deadline week (2026-11-30..12-06): its scenario's now lies within or just before that week.
    const dl = by("deadline")[0];
    expect(dl.now >= "2026-11-29" && dl.now <= "2026-12-07").toBe(true);
    // Holiday scenario falls in/at the break week (2026-11-23..29).
    const h = by("holiday")[0];
    expect(h.now >= "2026-11-22" && h.now <= "2026-11-30").toBe(true);
    for (const s of scenarios) {
      const sc = JSON.parse(readFileSync(join(dir, s.id, "scenario.json"), "utf8"));
      expect(sc).toMatchObject({ id: s.id, now: s.now, tz: TZ, kind: s.kind, set: s.set });
      expect(Number.isNaN(Date.parse(sc.now))).toBe(false);
      expect(existsSync(join(dir, s.id, "db.sqlite"))).toBe(true);
    }
  });

  it("AC-4.1: clears planner output from every scenario db but keeps user data", async () => {
    const snap = join(tmp, "snap.db");
    seed(snap, { brk: true });
    const before = sha(snap);
    const dir = await build(snap);
    expect(sha(snap), "snapshot untouched").toBe(before);
    for (const s of index(dir).scenarios) {
      const db = openDb(join(dir, s.id, "db.sqlite"));
      try {
        expect(db.prepare("SELECT id FROM planned_sessions WHERE source IN ('agent','deterministic')").all()).toEqual([]);
        expect(db.prepare("SELECT id FROM planned_sessions").all()).toEqual([{ id: "ps-user" }]);
        expect(db.prepare("SELECT COUNT(*) n FROM planner_state").get()).toEqual({ n: 0 });
        expect(db.prepare("SELECT COUNT(*) n FROM plan_notes").get()).toEqual({ n: 0 });
        expect(db.prepare("SELECT id FROM questions WHERE status='open'").all()).toEqual([]);
        expect((db.prepare("SELECT COUNT(*) n FROM todos").get() as { n: number }).n).toBeGreaterThan(0);
      } finally {
        db.close();
      }
    }
  });

  it("AC-4.1: splits tuning/heldout by a recorded rule and rebuilds identically", async () => {
    const snap = join(tmp, "snap.db");
    seed(snap, { brk: true });
    const dir = await build(snap);
    const first = readFileSync(join(dir, "index.json"), "utf8");
    const idx = JSON.parse(first) as ReturnType<typeof index>;
    expect(typeof idx.rule).toBe("string");
    expect(idx.rule.length).toBeGreaterThan(0);
    const sets = new Set(idx.scenarios.map((s) => s.set));
    expect([...sets].every((x) => x === "tuning" || x === "heldout")).toBe(true);
    expect(sets.has("tuning") && sets.has("heldout")).toBe(true);
    const dir2 = await build(snap, join(tmp, "scen2"));
    expect(readFileSync(join(dir2, "index.json"), "utf8")).toBe(first);
    const { loadScenarios } = await load("lab/scenarios.ts");
    const loaded = await loadScenarios(dir);
    expect(loaded.map((s: Sc) => s.id)).toEqual(idx.scenarios.map((s) => s.id));
  });

  it("AC-4.1: makes no holiday scenario when academic_periods has no break", async () => {
    const snap = join(tmp, "snap.db");
    seed(snap);
    const { scenarios } = index(await build(snap));
    expect(scenarios.some((s) => s.kind === "holiday")).toBe(false);
    expect(scenarios.some((s) => s.kind === "weekly")).toBe(true);
  });

  it("AC-4.1: reads LAB_DIR/snapshot/planner.db and writes under scenariosDir() by default", async () => {
    mkdirSync(join(labDir, "snapshot"));
    seed(join(labDir, "snapshot", "planner.db"));
    const { buildScenarios } = await load("lab/scenarios.ts");
    const { scenariosDir } = await load("lab/paths.ts");
    await buildScenarios();
    expect(existsSync(join(scenariosDir(), "index.json"))).toBe(true);
  });
});

describe("lab candidate", () => {
  it("AC-4.4: production candidate round-trips through writeCandidate/readCandidate with instructions copied", async () => {
    const { productionCandidate, writeCandidate, readCandidate } = await load("lab/candidate.ts");
    const m = productionCandidate();
    expect(m).toMatchObject({ parent: null, stages: { extractor: { enabled: expect.any(Boolean) }, reviewer: expect.anything(), conflict: expect.anything() } });
    expect(["A", "B", "C", "D"]).toContain(m.phase);
    const dir = join(tmp, "cand");
    await writeCandidate(dir, m);
    expect(existsSync(join(dir, "instructions"))).toBe(true);
    expect(readdirSync(join(dir, "instructions")).length).toBeGreaterThan(0);
    expect(typeof m.gitSha).toBe("string");
    expect(m.gitSha.length).toBeGreaterThan(0);
    expect(typeof m.rationale).toBe("string");
    expect(m.rationale.length).toBeGreaterThan(0);
    const back = await readCandidate(dir);
    expect(back.gitSha).toBe(m.gitSha);
    expect(back.rationale).toBe(m.rationale);
    expect(back.id).toBe(m.id);
    expect(back.stages).toEqual(m.stages);
    expect(back.placement).toEqual(m.placement);
  });
});

describe("lab harness", () => {
  const prepare = async () => {
    const snap = join(tmp, "snap.db");
    seed(snap, { brk: true });
    const dir = await build(snap);
    const { loadScenarios } = await load("lab/scenarios.ts");
    const scenarios = (await loadScenarios(dir)) as Sc[];
    const { productionCandidate, writeCandidate } = await load("lab/candidate.ts");
    const cand = join(tmp, "cand");
    await writeCandidate(cand, productionCandidate());
    process.env.PLANNER_CLAUDE_BIN = FAKE_CLAUDE;
    process.env.FAKE_CLAUDE_FIXTURE = PLAN_EMPTY;
    process.env.FAKE_CLAUDE_FIXTURE_EXTRACTOR = join(FX, "extract-valid.json");
    process.env.FAKE_CLAUDE_FIXTURE_REVIEWER = join(FX, "review-valid.json");
    const { runCandidate } = await load("lab/harness/index.ts");
    return { dir, scenarios: scenarios.slice(0, 2), cand, runCandidate };
  };
  const run = (p: Awaited<ReturnType<typeof prepare>>, out: string, extra: Record<string, unknown> = {}) =>
    p.runCandidate(p.cand, p.scenarios, { worktree: PW, outDir: join(tmp, out), env: { ...process.env }, ...extra }) as Promise<Res[]>;

  const isCal = (c: Cal) => typeof c.title === "string" && typeof c.start === "string" && typeof c.end === "string" && c.start < c.end;
  const proj = (cal: Cal[]) => cal.map((c) => [c.title, c.start, c.end]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  it("AC-4.2: records calendar, validation, questions, warnings, wall_ms and usage; scenario db is never modified", async () => {
    const p = await prepare();
    const hashes = p.scenarios.map((s) => sha(join(p.dir, s.id, "db.sqlite")));
    const res = await run(p, "out1");
    expect(res).toHaveLength(p.scenarios.length);
    for (const r of res) {
      expect(r.status).toBe("ok");
      expect(r.calendar.length).toBeGreaterThan(0);
      expect(r.calendar.every(isCal)).toBe(true);
      expect(r.calendar.some((c) => /^(Lecture \d|Task )/.test(c.title)), "a seeded event or todo appears").toBe(true);
      expect(Array.isArray(r.validation)).toBe(true); // validate() returns Violation[]
      expect(Array.isArray(r.questions)).toBe(true);
      expect(Array.isArray(r.warnings)).toBe(true);
      expect(r.wall_ms).toBeGreaterThanOrEqual(0);
      expect(typeof r.usage).toBe("object");
      expect(r.usage).toHaveProperty("extractor");
      for (const u of Object.values(r.usage) as Record<string, unknown>[]) expect(Object.keys(u)).toEqual(expect.arrayContaining(["cost_usd", "input_tokens", "output_tokens"]));
    }
    p.scenarios.forEach((s, i) => expect(sha(join(p.dir, s.id, "db.sqlite")), s.id).toBe(hashes[i]));
    for (const s of p.scenarios) {
      const f = join(tmp, "out1", s.id, "result.json");
      expect(existsSync(f), f).toBe(true);
      expect(JSON.parse(readFileSync(f, "utf8"))).toMatchObject({ scenario: s.id, status: "ok" });
    }
  }, 120_000);

  it("AC-4.2: a failing CLI is recorded per scenario without throwing", async () => {
    const p = await prepare();
    process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
    const bad = await run(p, "out-err");
    expect(bad.map((r) => r.scenario)).toEqual(p.scenarios.map((s) => s.id)); // the planner may fall back to rules and still be ok
  }, 120_000);

  it("AC-4.2: a fake CLI that works finishes ok within the same timeout a hang is cut by", async () => {
    const p = await prepare();
    const ctl = await run(p, "out-ctl", { timeoutMs: 20_000 });
    expect(ctl.map((r) => r.status)).toEqual(p.scenarios.map(() => "ok"));
  }, 120_000);

  it("AC-4.2: a hang is recorded as timeout, and the hung process is killed", async () => {
    const p = await prepare();
    const pidFile = join(tmp, "claude.pid");
    process.env.FAKE_CLAUDE_MODE = "hang";
    process.env.FAKE_CLAUDE_PID_FILE = pidFile;
    const hung = await run(p, "out-hang", { timeoutMs: 20_000 });
    expect(hung.map((r) => r.status)).toEqual(p.scenarios.map(() => "timeout"));
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number(readFileSync(pidFile, "utf8"));
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    await expect.poll(alive, { timeout: 5000 }).toBe(false);
  }, 180_000);

  it("AC-4.2: a worktree without lab/harness/run-one.ts is recorded as status error, not thrown", async () => {
    const p = await prepare();
    const empty = join(tmp, "empty-worktree");
    mkdirSync(empty);
    const res = await run({ ...p, scenarios: p.scenarios.slice(0, 1) }, "out-wt", { worktree: empty });
    expect(res.map((r) => r.status)).toEqual(["error"]);
  }, 120_000);

  it("AC-4.3: a run never reaches Google even with a usable planner account (dryRun)", async () => {
    const p = await prepare();
    const spy = join(tmp, "fetch.log");
    const hashes = p.scenarios.map((s) => sha(join(p.dir, s.id, "db.sqlite")));
    // The planner writes its own rows to the db it opens, so each run uses a fresh temp copy; dryRun only skips Google writes.
    const res = await run(p, "out3", { env: { ...process.env, NODE_OPTIONS: `--import ${FETCH_SPY}`, FETCH_SPY_LOG: spy } });
    for (const r of res) {
      expect(r.status).toBe("ok");
      expect(r.calendar.length).toBeGreaterThan(0);
      expect(JSON.stringify(r.warnings)).not.toMatch(/google|calendar sync|writePlannedSessions/i);
    }
    const lines = readFileSync(spy, "utf8").trim().split("\n");
    expect(lines).toContain("loaded"); // the spy really ran in the subprocess
    expect(lines.filter((l) => /google/i.test(l))).toEqual([]);
    p.scenarios.forEach((s, i) => expect(sha(join(p.dir, s.id, "db.sqlite"))).toBe(hashes[i]));
  }, 120_000);

  it("AC-4.4: re-running the same manifest gives the same calendar", async () => {
    const p = await prepare();
    const a = await run(p, "outA");
    const b = await run(p, "outB");
    expect(a.every((r) => r.calendar.length > 0)).toBe(true);
    expect(a.map((r) => proj(r.calendar))).toEqual(b.map((r) => proj(r.calendar)));
    expect(a.map((r) => r.scenario)).toEqual(b.map((r) => r.scenario));
  }, 180_000);
});

describe("lab paths and snapshot guards", () => {
  it("snapshotDir() ends with /snapshot", async () => {
    const { snapshotDir } = await load("lab/paths.ts");
    expect(snapshotDir().endsWith("/snapshot")).toBe(true);
    expect(snapshotDir()).toBe(join(labDir, "snapshot"));
  });

  it("rejects an invalid user selector without invoking docker", async () => {
    const log = join(tmp, "docker.log");
    process.env.LAB_DOCKER = FAKE_DOCKER;
    process.env.FAKE_DOCKER_LOG = log;
    const { runSnapshot } = await load("lab/snapshot.ts");
    for (const user of ["", "a b; rm -rf /", "x'y"]) await expect(runSnapshot({ user })).rejects.toThrow(/selector/i);
    await expect(runSnapshot({})).rejects.toThrow(/selector/i);
    expect(existsSync(log)).toBe(false);
  });
});

describe("review fixes: harness abort", () => {
  it("an abort signal kills the running scenario process and returns promptly", async () => {
    const { mkdirSync: mk, mkdtempSync: mt, writeFileSync: wf, chmodSync } = await import("node:fs");
    const root = mt(join(tmpdir(), "abort-"));
    try {
      const { productionCandidate, writeCandidate } = await load("lab/candidate.ts");
      const { runCandidate } = await load("lab/harness/index.ts");
      const cand = join(root, "cand");
      await writeCandidate(cand, productionCandidate());
      mk(join(root, "wt/node_modules/.bin"), { recursive: true });
      wf(join(root, "wt/node_modules/.bin/tsx"), "#!/bin/sh\nsleep 30\n");
      chmodSync(join(root, "wt/node_modules/.bin/tsx"), 0o755);
      mk(join(root, "sc"));
      wf(join(root, "sc/db.sqlite"), "");
      wf(join(root, "sc/scenario.json"), "{}");
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 800);
      const t0 = Date.now();
      const res = await runCandidate(cand, [{ id: "s1", dir: join(root, "sc") }], { worktree: join(root, "wt"), outDir: join(root, "out"), timeoutMs: 60_000, signal: ac.signal });
      expect(Date.now() - t0).toBeLessThan(10_000);
      expect(res[0].status).not.toBe("ok");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});

describe("BUG1 harness default env for planner subprocesses", () => {
  const KEYS = ["PATH", "ENVDUMP", "LAB_CLAUDE_CONFIG_DIR", "LAB_CLAUDE_BIN", "PLANNER_CLAUDE_CONFIG_DIR", "PLANNER_CLAUDE_HOME", "PLANNER_CLAUDE_NO_PERSIST", "PLANNER_CLAUDE_BIN", "HOME"];
  let savedEnv: Record<string, string | undefined>;
  beforeEach(() => { savedEnv = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])); });
  afterEach(() => { for (const k of KEYS) savedEnv[k] === undefined ? delete process.env[k] : (process.env[k] = savedEnv[k]); });

  /** Runs the harness with env unset, with a fake `npx` that dumps the env it receives. */
  async function childEnv(): Promise<Record<string, string>> {
    const bin = join(tmp, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "npx"), '#!/bin/sh\nenv > "$ENVDUMP"\nexit 0\n', { mode: 0o755 });
    const sc = join(tmp, "sc");
    mkdirSync(sc);
    writeFileSync(join(sc, "db.sqlite"), "");
    writeFileSync(join(sc, "scenario.json"), "{}");
    const cand = join(tmp, "cand");
    const { productionCandidate, writeCandidate } = await load("lab/candidate.ts");
    await writeCandidate(cand, productionCandidate());
    process.env.ENVDUMP = join(tmp, "env.txt");
    process.env.PATH = `${bin}:${process.env.PATH}`;
    delete process.env.PLANNER_CLAUDE_CONFIG_DIR; delete process.env.PLANNER_CLAUDE_HOME; delete process.env.PLANNER_CLAUDE_BIN; delete process.env.PLANNER_CLAUDE_NO_PERSIST;
    const { runCandidate } = await load("lab/harness/index.ts");
    await runCandidate(cand, [{ id: "s1", now: "2026-11-15T12:00:00Z", tz: TZ, kind: "weekly", set: "tuning", dir: sc }], { worktree: tmp, outDir: join(tmp, "out"), concurrency: 1 });
    return Object.fromEntries(readFileSync(process.env.ENVDUMP, "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  }

  it("BUG1: default env sets PLANNER_CLAUDE_* from LAB_CLAUDE_* and LAB_DIR", async () => {
    process.env.LAB_CLAUDE_CONFIG_DIR = join(tmp, "cfg");
    process.env.LAB_CLAUDE_BIN = "/opt/fake/claude-bin";
    const e = await childEnv();
    expect(e.PLANNER_CLAUDE_CONFIG_DIR).toBe(join(tmp, "cfg"));
    expect(e.PLANNER_CLAUDE_HOME).toBe(join(labDir, "claude-home"));
    expect(e.PLANNER_CLAUDE_NO_PERSIST).toBe("1");
    expect(e.PLANNER_CLAUDE_BIN).toBe("/opt/fake/claude-bin");
  });

  it("BUG1: without LAB_CLAUDE_* the config dir is $HOME/.claude and the bin is 'claude'", async () => {
    delete process.env.LAB_CLAUDE_CONFIG_DIR; delete process.env.LAB_CLAUDE_BIN;
    process.env.HOME = join(tmp, "home");
    const e = await childEnv();
    expect(e.PLANNER_CLAUDE_CONFIG_DIR).toBe(join(tmp, "home", ".claude"));
    expect(e.PLANNER_CLAUDE_BIN).toBe("claude");
  });
});
