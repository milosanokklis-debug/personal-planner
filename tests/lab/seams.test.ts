// RED tests for the lab seams (stage model, usage, dryRun, stages, placement config, PLANNER_CLAUDE_HOME).
// Option and config key names are proposed: see the planned-API notes in the task.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runExtractor } from "@/lib/agent/extractor";
import { childEnv, spawnClaude } from "@/lib/agent/cli";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { addUser, seedWizardDone } from "../fixtures/judgment/week";

const h = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock("@/lib/integrations", () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));

const PLAN = fileURLToPath(new URL("../fixtures/planner/", import.meta.url));
const FAKE = join(PLAN, "fake-claude.mjs");
const FAKE_USAGE = fileURLToPath(new URL("./fixtures/fake-claude-usage.mjs", import.meta.url));
const NOW = new Date("2026-02-02T09:00:00.000Z");
const U = "u-lab";
const USER = { id: U, email: "u-lab@x.test" };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

let tmp: string;
const saved = { ...process.env };
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "lab-seams-"));
  writeFileSync(join(tmp, "extractor.md"), "EXTRACTOR");
  writeFileSync(join(tmp, "reviewer.md"), "REVIEWER");
  h.write.mockReset().mockResolvedValue({ errors: [] });
  Object.assign(process.env, { PLANNER_INSTRUCTIONS_DIR: tmp, PLANNER_CLAUDE_CONFIG_DIR: join(tmp, "cfg") });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  process.env = { ...saved };
});

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, U);
  seedWizardDone(db, U);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), U, "America/New_York", "{}");
  upsertSourceTodo(db, U, { source: "canvas", sourceRef: "cv-p", title: "Paper", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 120, area: "school" });
  return db;
}
const ctx = (db: ReturnType<typeof setup>) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
const plan = (opts: object) => {
  const db = setup();
  return (runPlanner as Loose)(USER, ctx(db), opts) as Promise<{ status: string; planned?: unknown[]; summary?: Record<string, unknown> }>;
};
const plannedOf = (r: Awaited<ReturnType<typeof plan>>) => (r.planned ?? r.summary?.planned) as unknown[] | undefined;
const calls = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { agent: string }) : [];

describe("AC-1.2 stage model and usage", () => {
  it("AC-1.2 runExtractor passes --model sonnet by default and returns usage from the envelope", async () => {
    const argsFile = join(tmp, "args.json");
    Object.assign(process.env, { PLANNER_CLAUDE_BIN: FAKE_USAGE, FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = (await (runExtractor as Loose)({ now: NOW.toISOString() })) as { ok: boolean; usage?: Record<string, unknown> };
    const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    expect(r.ok).toBe(true);
    expect(r.usage).toMatchObject({ model: "sonnet", cost_usd: 0.0123, input_tokens: 11, output_tokens: 22, cache_read_tokens: 33, cache_creation_tokens: 44 });
  });

  it("AC-1.2 stage model haiku gives --model haiku", async () => {
    const argsFile = join(tmp, "args.json");
    Object.assign(process.env, { PLANNER_CLAUDE_BIN: FAKE_USAGE, FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = (await (runExtractor as Loose)({ now: NOW.toISOString() }, { model: "haiku" })) as { ok: boolean };
    const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
    expect(r.ok).toBe(true);
  });
});

describe("AC-1.3 dryRun", () => {
  it("AC-1.3 dryRun writes no sessions and returns the placed rows", async () => {
    Object.assign(process.env, { PLANNER_CLAUDE_BIN: "/nonexistent/claude" });
    const db = setup();
    const r = (await (runPlanner as Loose)(USER, ctx(db), { dryRun: true })) as { status: string; planned?: unknown[]; summary?: Record<string, unknown> };
    expect(r.status).toBe("ok");
    expect(h.write).not.toHaveBeenCalled();
    expect((plannedOf(r) ?? []).length).toBeGreaterThan(0);
  });
});

describe("AC-1.4 stages", () => {
  const fakeEnv = (callsFile: string) =>
    Object.assign(process.env, {
      PLANNER_CLAUDE_BIN: FAKE,
      FAKE_CLAUDE_CALLS_FILE: callsFile,
      FAKE_CLAUDE_FIXTURE_EXTRACTOR: "extract-valid.json",
      FAKE_CLAUDE_FIXTURE_REVIEWER: "review-valid.json",
    });

  it("AC-1.4 extractor disabled: no extractor CLI call, rule-based fallback used", async () => {
    const f = join(tmp, "calls.jsonl");
    fakeEnv(f);
    const r = await plan({ dryRun: true, stages: { extractor: { enabled: false } } });
    expect(r.status).toBe("ok");
    expect(calls(f).filter((c) => c.agent === "extractor")).toHaveLength(0);
    expect(r.summary?.agent).toBe("fallback");
  });

  it("AC-1.4 reviewer disabled: no reviewer CLI call, review skipped", async () => {
    const f = join(tmp, "calls.jsonl");
    fakeEnv(f);
    const r = await plan({ dryRun: true, stages: { reviewer: { enabled: false } } });
    expect(r.status).toBe("ok");
    expect(calls(f).filter((c) => c.agent === "reviewer")).toHaveLength(0);
    expect(r.summary?.review).toBe("skipped");
    const warnings = (r.summary?.warnings ?? []) as string[];
    expect(warnings.some((w) => w.includes("reviewer unavailable"))).toBe(false);
  });
});

describe("AC-1.5 placement config", () => {
  it("AC-1.5 placement overrides change the plan", async () => {
    Object.assign(process.env, { PLANNER_CLAUDE_BIN: "/nonexistent/claude" });
    // Compare placed rows by content only (no ids). floorMin 1200 cannot be met on any day (a day has 1440 min and sleep
    // takes hours of it), and place.ts floorOk refuses every task chunk that would leave a day under the floor, so the
    // Paper task drops out of the plan. The default floor is 60 (overflow.ts DEFAULT_FLOOR_MIN), which never binds here.
    const rows = (r: Awaited<ReturnType<typeof plan>>) =>
      (plannedOf(r) ?? []).map((x) => {
        const { category, title, start, end } = x as { category: string; title: string; start: string; end: string };
        return { category, title, start, end };
      });
    const base = rows(await plan({ dryRun: true }));
    const tight = rows(await plan({ dryRun: true, placement: { floorMin: 1200 } }));
    expect(base.length).toBeGreaterThan(0);
    expect(tight).not.toEqual(base);
  });

  it("AC-1.5 DEFAULT_PLACEMENT_CONFIG equals today's inline values", async () => {
    // Module does not exist yet: a missing module becomes an assertion failure on the undefined export, not a crash.
    const m = (await import("@/lib/planner/place/config" as string).catch(() => ({}))) as Loose;
    expect(m.DEFAULT_PLACEMENT_CONFIG).toMatchObject({
      travelMin: 15, freeMin: 10, floorMin: 60, weeklyMin: 120, chunkMax: 90, mergedMaxMin: 180,
      maxFreeMin: 240, freezeMs: 3 * 3600000, taskHorizonDays: 14, defaultEstimateMin: 45,
    });
  });
});

describe("AC-1.6 PLANNER_CLAUDE_HOME", () => {
  it("AC-1.6 set: child HOME is that folder and no home/ is created in the config dir", async () => {
    const home = join(tmp, "myhome");
    Object.assign(process.env, { PLANNER_CLAUDE_HOME: home });
    expect(childEnv(FAKE).HOME).toBe(home);
    await spawnClaude(FAKE, [], "{}", 10000);
    expect(existsSync(join(tmp, "cfg", "home"))).toBe(false);
  });

  it("AC-1.6 unset: HOME stays inside the config dir (today's behaviour) with a HOME override present", async () => {
    delete process.env.PLANNER_CLAUDE_HOME;
    expect(childEnv(FAKE).HOME).toBe(join(tmp, "cfg", "home"));
    await spawnClaude(FAKE, [], "{}", 10000);
    expect(existsSync(join(tmp, "cfg", "home"))).toBe(true);
    // And the set case must differ from it (guards a no-op implementation).
    process.env.PLANNER_CLAUDE_HOME = join(tmp, "other");
    expect(childEnv(FAKE).HOME).toBe(join(tmp, "other"));
  });
});
