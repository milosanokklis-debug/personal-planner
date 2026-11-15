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

describe("anchor base", () => {
  it("resume recreates the anchor at the original base even when checkout HEAD contains the lab branch", async () => {
    writeFileSync(rubric, RUBRIC({ bar: { criticMean: 6, criticMin: 6, metricsScore: 2, mealSleepHit: 2, freeFloorMet: 2, gatePass: 1 } }));
    const base = sh(checkout, "rev-parse", "HEAD");
    const a = await go({ maxRounds: 1 });
    expect(sh(wt(a.runId), "rev-parse", "HEAD")).not.toBe(base);
    sh(checkout, "worktree", "remove", "--force", join(lab, "worktrees", `${a.runId}-anchor`));
    sh(checkout, "merge", "--ff-only", `lab/${a.runId}`);
    const b = await go({ maxRounds: 2 });
    expect(b.runId).toBe(a.runId);
    expect(sh(join(lab, "worktrees", `${a.runId}-anchor`), "rev-parse", "HEAD")).toBe(base);
  });
});
