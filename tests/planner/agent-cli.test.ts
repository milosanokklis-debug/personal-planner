import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLAN_JSON_SCHEMA, childEnv, runClaude, validatePlan } from "@/lib/agent/cli";

const FIX = fileURLToPath(new URL("../fixtures/planner/", import.meta.url));
const FAKE = join(FIX, "fake-claude.mjs");
const fixtureText = (name: string) => readFileSync(join(FIX, name), "utf8");
const fixtureJson = (name: string): unknown => JSON.parse(fixtureText(name));
const context = { now: "2026-11-16T12:00:00.000Z", events: [], todos: [] };

let tmp: string;
const saved = { ...process.env };
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fake-claude-"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (k.startsWith("FAKE_CLAUDE_")) delete process.env[k];
  Object.assign(process.env, saved);
});
const setEnv = (e: Record<string, string>) => Object.assign(process.env, e);
const isDead = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};
const waitDead = async (pid: number) => {
  for (let i = 0; i < 40 && !isDead(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return isDead(pid);
};

describe("AC-3.1 runner with the fake CLI", () => {
  it("AC-3.1 returns the parsed plan from a valid fixture (result string)", async () => {
    const r = await runClaude({ bin: FAKE, context });
    expect(r).toEqual({ ok: true, plan: fixtureJson("valid-plan.json") });
  });

  it("AC-3.1 accepts the plan in structured_output as well", async () => {
    setEnv({ FAKE_CLAUDE_ENVELOPE: "structured" });
    const r = await runClaude({ bin: FAKE, context });
    expect(r).toEqual({ ok: true, plan: fixtureJson("valid-plan.json") });
  });

  it("AC-3.1 sends the context as JSON on stdin", async () => {
    const stdinFile = join(tmp, "stdin.txt");
    setEnv({ FAKE_CLAUDE_STDIN_FILE: stdinFile });
    await runClaude({ bin: FAKE, context });
    expect(existsSync(stdinFile)).toBe(true);
    expect(JSON.parse(readFileSync(stdinFile, "utf8"))).toEqual(context);
  });

  it("AC-3.1 args: -p, --model sonnet, json output, haiku agent, no file/shell/web/MCP tools", async () => {
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_ARGS_FILE: argsFile });
    await runClaude({ bin: FAKE, context });
    expect(existsSync(argsFile)).toBe(true);
    const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
    const val = (flag: string) => args[args.indexOf(flag) + 1];

    expect(args).toContain("-p");
    expect(val("--model")).toBe("sonnet");
    expect(val("--output-format")).toBe("json");

    const agents = JSON.parse(val("--agents")) as Record<string, { model: string; description?: string; prompt?: string; tools?: string[] }>;
    const defs = Object.values(agents);
    expect(defs.length).toBeGreaterThan(0);
    const haiku = defs.filter((d) => d.model === "haiku");
    expect(haiku.length).toBeGreaterThan(0);
    // The haiku subagent itself has no tools (key absent or empty array).
    for (const d of haiku) expect(d.tools ?? []).toEqual([]);

    // Main agent: only Task/Agent may be enabled (--tools Task), or every dangerous tool is denied.
    // `--tools ""` is wrong: it also disables Task, so the subagent could not be called.
    const banned = ["Bash", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch"];
    const list = (flags: string[]) => args.flatMap((a, i) => (flags.includes(a) ? (args[i + 1] ?? "").split(/[ ,]+/).filter(Boolean) : []));
    const toolsIdx = args.indexOf("--tools");
    if (toolsIdx >= 0) {
      const tools = list(["--tools"]);
      expect(tools.length).toBeGreaterThan(0);
      for (const t of tools) expect(["Task", "Agent"]).toContain(t);
    } else {
      const denied = list(["--disallowedTools", "--disallowed-tools"]);
      for (const t of banned) expect(denied).toContain(t);
    }
    const allowed = list(["--allowedTools", "--allowed-tools"]);
    for (const t of banned) expect(allowed.some((a) => a.startsWith(t))).toBe(false);
    expect(allowed.some((a) => a.startsWith("mcp__"))).toBe(false);
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("AC-3.1 PLAN_JSON_SCHEMA is a JSON schema object limiting memories to 5", () => {
    expect(PLAN_JSON_SCHEMA.type).toBe("object");
    const memories = (PLAN_JSON_SCHEMA.properties as Record<string, { maxItems?: number }>)?.memories;
    expect(memories?.maxItems).toBe(5);
  });

  it("AC-3.1 validatePlan accepts the valid fixture and a minimal plan", () => {
    expect(validatePlan(fixtureJson("valid-plan.json"))).toEqual({ ok: true, plan: fixtureJson("valid-plan.json") });
    const minimal = { sessions: { add: [], move: [], drop: [] }, memories: [] };
    expect(validatePlan(minimal)).toEqual({ ok: true, plan: minimal });
  });
});

describe("AC-3.2 invalid plans give a typed error and never throw", () => {
  const bad = ["malformed.json", "wrong-types.json", "overlong-text.json", "too-many-memories.json"];
  const expectTypedError = (r: { ok: boolean; error?: string }) => {
    expect(r.ok).toBe(false);
    expect(typeof r.error).toBe("string");
    expect(r.error).not.toBe("not implemented");
    expect(r.error?.length).toBeGreaterThan(0);
  };

  it("AC-3.2 validatePlan rejects overlong text and 6 memories", () => {
    const p = fixtureJson("overlong-text.json") as { sessions: { add: { title: string }[] } };
    expect(p.sessions.add[0].title.length).toBeGreaterThan(120);
    expect((fixtureJson("too-many-memories.json") as { memories: unknown[] }).memories).toHaveLength(6);
    expect(() => JSON.parse(fixtureText("malformed.json"))).toThrow();
    for (const f of ["overlong-text.json", "too-many-memories.json"]) {
      expectTypedError(validatePlan(fixtureJson(f)) as never);
    }
  });

  it("AC-3.2 validatePlan rejects each single wrong-typed or malformed field", () => {
    const base = fixtureJson("valid-plan.json") as Record<string, unknown>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mut = (f: (p: Record<string, any>) => void) => {
      const p = structuredClone(base);
      f(p);
      return validatePlan(p) as never;
    };
    expectTypedError(mut((p) => (p.sessions.add[0].goal_id = "7")));
    expectTypedError(mut((p) => (p.sessions.add[0].title = 42)));
    expectTypedError(mut((p) => (p.sessions.add[0].start = "not-a-date")));
    expectTypedError(mut((p) => (p.sessions.add[0].todos[0].priority = "high")));
    expectTypedError(mut((p) => (p.memories[0].kind = "rumor")));
    expectTypedError(mut((p) => (p.sessions.move = [{ session_id: "1", start: "2026-11-17T09:00:00.000Z" }])));
    expectTypedError(mut((p) => (p.sessions.move = [{ session_id: 1 }])));
    expectTypedError(mut((p) => (p.sessions.drop = [{}])));
    expectTypedError(mut((p) => (p.sessions.drop = [5])));
  });

  it("AC-3.2 validatePlan rejects non-objects without throwing", () => {
    for (const v of [null, undefined, 5, "x", [], {}, { sessions: 1 }, { sessions: { add: [], move: [], drop: [] } }]) {
      expect(() => validatePlan(v)).not.toThrow();
      expectTypedError(validatePlan(v) as never);
    }
  });

  it("AC-3.2 validatePlan enforces field limits and enums", () => {
    const base = fixtureJson("valid-plan.json") as Record<string, unknown>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mut = (f: (p: Record<string, any>) => void) => {
      const p = structuredClone(base);
      f(p);
      return validatePlan(p) as never;
    };
    expectTypedError(mut((p) => (p.sessions.add[0].todos[0].priority = 4)));
    expectTypedError(mut((p) => (p.sessions.add[0].todos[0].explainer = "e".repeat(501))));
    expectTypedError(mut((p) => (p.sessions.add[0].todos[0].title = "t".repeat(201))));
    expectTypedError(mut((p) => (p.memories[0].content = "m".repeat(501))));
    expectTypedError(mut((p) => (p.notes = "n".repeat(1001))));
    expectTypedError(mut((p) => (p.sessions.add[0].start = "tomorrow-ish")));
    expectTypedError(mut((p) => (p.sessions.add[0].todos = Array.from({ length: 11 }, () => ({ title: "x", priority: 0 })))));
    expectTypedError(mut((p) => (p.sessions.add[0].todos[0].source_ref = { type: "sms", id: "1" })));
  });

  it("AC-3.2 runClaude returns a typed error for each bad fixture (result text envelope)", async () => {
    for (const f of bad) {
      setEnv({ FAKE_CLAUDE_FIXTURE: f });
      const r = await runClaude({ bin: FAKE, context });
      expectTypedError(r as never);
    }
  });

  it("AC-3.2 runClaude returns a typed error for bad fixtures via structured_output", async () => {
    for (const f of ["wrong-types.json", "overlong-text.json", "too-many-memories.json"]) {
      setEnv({ FAKE_CLAUDE_FIXTURE: f, FAKE_CLAUDE_ENVELOPE: "structured" });
      const r = await runClaude({ bin: FAKE, context });
      expectTypedError(r as never);
    }
  });
});

describe("AC-3.3 failures return an error result and kill the child", () => {
  it("AC-3.3 missing binary", async () => {
    const r = await runClaude({ bin: join(tmp, "does-not-exist"), context });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).not.toBe("not implemented");
    expect((r as { error: string }).error.length).toBeGreaterThan(0);
  });

  it("AC-3.3 non-zero exit", async () => {
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_MODE: "exit-nonzero", FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = await runClaude({ bin: FAKE, context });
    expect(existsSync(argsFile)).toBe(true); // the child really ran
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).not.toBe("not implemented");
  });

  it("AC-3.3 exit 0 but envelope is_error true", async () => {
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_MODE: "is-error", FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = await runClaude({ bin: FAKE, context });
    expect(existsSync(argsFile)).toBe(true);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).not.toBe("not implemented");
    expect((r as { error: string }).error.length).toBeGreaterThan(0);
  });

  it("AC-3.3 hang past timeout: error result and child is killed", async () => {
    const pidFile = join(tmp, "pid");
    setEnv({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_PID_FILE: pidFile });
    const t0 = Date.now();
    const r = await runClaude({ bin: FAKE, context, timeoutMs: 500 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(existsSync(pidFile)).toBe(true); // the child really started
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(pid).toBeGreaterThan(0);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/time/i);
    expect(await waitDead(pid)).toBe(true);
  });

  it("AC-3.3 timeout kills the whole process group, including grandchildren", async () => {
    const pidFile = join(tmp, "pid");
    setEnv({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_PID_FILE: pidFile });
    await runClaude({ bin: FAKE, context, timeoutMs: 300 });
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(await waitDead(pid)).toBe(true);
    expect(() => process.kill(-pid, 0)).toThrow(); // group is gone
  });

  it("child env: FAKE_CLAUDE_* reaches only a non-default bin; API keys never reach it", () => {
    setEnv({ FAKE_CLAUDE_MODE: "x", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CONFIG_DIR: "/d" });
    expect(childEnv("claude").FAKE_CLAUDE_MODE).toBeUndefined();
    expect(childEnv(FAKE).FAKE_CLAUDE_MODE).toBe("x");
    for (const b of ["claude", FAKE]) {
      expect(childEnv(b).ANTHROPIC_API_KEY).toBeUndefined();
      expect(childEnv(b).ANTHROPIC_AUTH_TOKEN).toBeUndefined();
      expect(childEnv(b).CLAUDE_CONFIG_DIR).not.toBe("/d"); // AC-1.1: parent value is never inherited
    }
  });

  it("validatePlan rejects a session_id used twice across move and drop", () => {
    const base = JSON.parse(readFileSync(join(fileURLToPath(new URL("../fixtures/planner/", import.meta.url)), "valid-plan.json"), "utf8"));
    const mv = { session_id: 7, start: "2026-11-16T15:00:00Z", end: "2026-11-16T16:00:00Z" };
    const mk = (move: unknown[], drop: unknown[]) => ({ ...base, sessions: { ...base.sessions, move, drop } });
    expect(validatePlan(mk([mv], [{ session_id: 7 }])).ok).toBe(false);
    expect(validatePlan(mk([mv, mv], [])).ok).toBe(false);
    expect(validatePlan(mk([mv], [{ session_id: 8 }])).ok).toBe(true);
  });
});
