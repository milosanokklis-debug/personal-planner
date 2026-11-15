// RED tests for the lab critic (AC-6.x). Fake CLI only; no model calls.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-critic.mjs", import.meta.url));
const ENV_KEYS = ["LAB_DIR", "LAB_CLAUDE_BIN", "LAB_CLAUDE_CONFIG_DIR", "LAB_BACKOFF_MS"];
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));

let saved: Record<string, string | undefined>;
let tmp: string;
const dirs: string[] = [];
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  tmp = mkdtempSync(join(tmpdir(), "critic-"));
  process.env.LAB_DIR = join(tmp, "lab");
  process.env.LAB_BACKOFF_MS = "20";
});
afterEach(() => {
  for (const k of ENV_KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  for (const d of [tmp, ...dirs.splice(0)]) rmSync(d, { recursive: true, force: true });
});

/** Wires the fake CLI: replies are kinds consumed in order ("valid" after the end). */
function fake(replies: string[], criteria = "c1,c2") {
  const d = mkdtempSync(join(tmpdir(), "critic-fake-"));
  dirs.push(d);
  const log = join(d, "log.jsonl");
  const rp = join(d, "replies.json");
  writeFileSync(rp, JSON.stringify(replies));
  const extraEnv = { FAKE_CRITIC_LOG: log, FAKE_CRITIC_REPLIES: rp, FAKE_CRITIC_STATE: join(d, "state"), FAKE_CRITIC_CRITERIA: criteria };
  const calls = () => { try { return readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return { extraEnv, calls };
}
const rubric = { version: "t", criteria: [{ id: "c1", title: "One" }, { id: "c2", title: "Two" }], bar: {}, K: 1, tolerance: 0.3, candidatesPerRound: 1, hash: "h" };
const item = (i: number) => ({
  scenarioKind: "week", calendar: [{ title: `Block-${i}`, category: "study", start: "2026-11-16T15:00:00Z", end: "2026-11-16T16:00:00Z" }], warnings: [], questions: [],
  candidate: `cand-secret-${i}`, manifest: `manifest-secret-${i}`, phase: `phase-secret-${i}`, model: `model-secret-${i}`, cost_usd: 0.123456 + i, tokens: 98765 + i,
});
const items = (n = 6) => Array.from({ length: n }, (_, i) => item(i));
/** Label order as presented in the prompt. */
const presented = (stdin: string) => [...stdin.matchAll(/^=== Calendar (\S+) ===$/gm)].map((m) => m[1]);
/** Which block title sits under which label. */
const titleOf = (stdin: string, label: string) => new RegExp(`=== Calendar ${label} ===[\\s\\S]*?(Block-\\d+)`).exec(stdin)?.[1];

describe("critic", () => {
  it("AC-6.1 prompt hides candidate identity, labels are opaque, order is seeded, args isolate", async () => {
    const { scoreCalendars } = await load("lab/critic.ts");
    const run = async (seed: number) => {
      const f = fake([]);
      const out = await scoreCalendars(items(), { seed, rubric, cwd: tmp, claude: { bin: FAKE, extraEnv: f.extraEnv } });
      return { out, call: f.calls()[0] };
    };
    const a = await run(1);
    expect(a.call).toBeDefined();
    for (const s of ["cand-secret", "manifest-secret", "phase-secret", "model-secret", "0.123456", "98765", "candidate", "cost_usd"]) expect(a.call.stdin).not.toContain(s);
    expect(a.call.stdin).not.toMatch(/opus|sonnet|haiku/i);
    const labels = presented(a.call.stdin);
    expect(labels).toHaveLength(6);
    expect(new Set(labels).size).toBe(6);
    // Seed 1 must really shuffle, otherwise the un-shuffle mapping below proves nothing.
    expect(labels.map((l) => titleOf(a.call.stdin, l))).not.toEqual(items().map((_, i) => `Block-${i}`));
    for (const l of labels) expect(l).toMatch(/^[A-Z]$/);
    // Results come back in input order: item i must carry the score of the label it was shown under.
    expect(a.out).toHaveLength(6);
    a.out.forEach((r: { scores: Record<string, number> }, i: number) => {
      const lab = labels.find((l) => titleOf(a.call.stdin, l) === `Block-${i}`)!;
      const k = lab.charCodeAt(0) - 65;
      expect(r.scores).toEqual({ c1: (k % 5) + 1, c2: Math.floor(k / 5) + 2 });
    });
    const a2 = await run(1);
    expect(presented(a2.call.stdin).map((l) => titleOf(a2.call.stdin, l))).toEqual(labels.map((l) => titleOf(a.call.stdin, l)));
    const orders = new Set<string>();
    for (const seed of [2, 3, 4, 5, 6]) { const r = await run(seed); orders.add(presented(r.call.stdin).map((l) => titleOf(r.call.stdin, l)).join()); }
    orders.add(labels.map((l) => titleOf(a.call.stdin, l)).join());
    expect(orders.size).toBeGreaterThan(1);
    const args: string[] = a.call.args;
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    for (const x of ["--no-session-persistence", "--setting-sources", "--disable-slash-commands", "--strict-mcp-config"]) expect(args).toContain(x);
  });

  it("AC-6.2 invalid reply is retried once; two failures give null scores, not 0", async () => {
    const { scoreCalendars } = await load("lab/critic.ts");
    const f = fake(["malformed", "valid"]);
    const ok = await scoreCalendars(items(2), { seed: 1, rubric, cwd: tmp, claude: { bin: FAKE, extraEnv: f.extraEnv } });
    expect(f.calls()).toHaveLength(2);
    expect(ok.every((r: { scores: unknown; mean: unknown }) => r.scores !== null && typeof r.mean === "number")).toBe(true);
    const g = fake(["malformed", "malformed"]);
    const bad = await scoreCalendars(items(2), { seed: 1, rubric, cwd: tmp, claude: { bin: FAKE, extraEnv: g.extraEnv } });
    expect(g.calls()).toHaveLength(2);
    for (const r of bad) { expect(r.scores).toBeNull(); expect(r.mean).toBeNull(); expect(r.defects).toEqual([]); }
  });

  it("AC-6.3 checkAnchor flags drift beyond tolerance in both directions", async () => {
    const { checkAnchor } = await load("lab/calibrate.ts");
    expect(checkAnchor(3, 3.5, 0.3)).toMatchObject({ reliable: false });
    expect(checkAnchor(3, 2.5, 0.3)).toMatchObject({ reliable: false });
    expect(checkAnchor(3, 3.2, 0.3).reliable).toBe(true);
    expect(checkAnchor(3, 3.25, 0.25).reliable).toBe(true);
    expect(checkAnchor(3, 3.5, 0.3).delta).toBeCloseTo(0.5);
    expect(checkAnchor(3, 2.5, 0.3).delta).toBeCloseTo(-0.5);
  });

  it("AC-6.4 stress scenarios are accepted only when the gate passes", async () => {
    const { acceptStressScenario } = await load("lab/calibrate.ts");
    expect(acceptStressScenario({ pass: true, reasons: [] }).accept).toBe(true);
    const r = acceptStressScenario({ pass: false, reasons: ["overlap at 15:00", "no break"] });
    expect(r.accept).toBe(false);
    expect(r.reason).toContain("overlap at 15:00");
    expect(r.reason).toContain("no break");
    const { gate } = await load("lab/score/gate.ts");
    const inputs = { window: { start: "2026-11-16T00:00:00Z", end: "2026-11-17T00:00:00Z" }, frozen: [], fixed: [], routines: [], tasks: [], freeFloorMin: 0, chunk: { minMin: 15, maxMin: 120 } };
    const ok = gate({ calendar: [], validation: [], inputs });
    expect(ok.pass).toBe(true);
    expect(acceptStressScenario(ok).accept).toBe(true);
    const failing = gate({ calendar: [], validation: [], inputs: { ...inputs, frozen: [{ title: "Lecture", start: "2026-11-16T09:00:00Z", end: "2026-11-16T10:00:00Z", category: "study" }] } });
    expect(failing.pass).toBe(false);
    const rej = acceptStressScenario(failing);
    expect(rej.accept).toBe(false);
    expect(rej.reason).toContain("Lecture");
  });

  it("AC-6.5 rate limit backs off and retries; env is isolated; events carry cost", async () => {
    const { spawnLabClaude } = await load("lab/claude.ts");
    process.env.LAB_CLAUDE_CONFIG_DIR = join(tmp, "cfg");
    const f = fake(["ratelimit", "valid"]);
    const events: { cost_usd: number }[] = [];
    const r = await spawnLabClaude({ model: "opus", stdin: "hi", cwd: tmp, timeoutMs: 10000, bin: FAKE, extraEnv: f.extraEnv, onEvent: (e: { cost_usd: number }) => events.push(e) });
    expect(r.ok).toBe(true);
    expect(r.rateLimited).toBe(false);
    expect(r.value).toEqual({ results: [] });
    expect(f.calls()).toHaveLength(2);
    const c = f.calls()[1];
    expect(c.home.startsWith(process.env.LAB_DIR!)).toBe(true);
    expect(c.configDir).toBe(join(tmp, "cfg"));
    expect(events.some((e) => e.cost_usd === 0.5)).toBe(true);
  });

  it("AC-6.5 abort during back-off stops with ok:false, rateLimited:true", async () => {
    const { spawnLabClaude } = await load("lab/claude.ts");
    process.env.LAB_BACKOFF_MS = "60000";
    const f = fake(["ratelimit", "ratelimit", "ratelimit"]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const r = await spawnLabClaude({ model: "opus", stdin: "hi", cwd: tmp, timeoutMs: 10000, bin: FAKE, extraEnv: f.extraEnv, signal: ac.signal });
    expect(r.ok).toBe(false);
    expect(r.rateLimited).toBe(true);
  });

  it("AC-6.5 a non-rate-limit failure is not retried", async () => {
    const { spawnLabClaude } = await load("lab/claude.ts");
    const f = fake(["fail", "valid"]);
    const r = await spawnLabClaude({ model: "opus", stdin: "hi", cwd: tmp, timeoutMs: 10000, bin: FAKE, extraEnv: f.extraEnv });
    expect(r.ok).toBe(false);
    expect(r.rateLimited).toBe(false);
    expect(f.calls()).toHaveLength(1);
  });
});
