import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { childEnv, spawnClaude } from "@/lib/agent/cli";

const FIX = fileURLToPath(new URL("../fixtures/planner/", import.meta.url));
const FAKE = join(FIX, "fake-claude.mjs");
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

describe("AC-3.3 failures return an error result and kill the child", () => {
  it("AC-3.3 missing binary", async () => {
    const r = await spawnClaude(join(tmp, "does-not-exist"), [], JSON.stringify(context), 5000);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).not.toBe("not implemented");
    expect((r as { error: string }).error.length).toBeGreaterThan(0);
  });

  it("AC-3.3 non-zero exit", async () => {
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_MODE: "exit-nonzero", FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = await spawnClaude(FAKE, [], JSON.stringify(context), 5000);
    expect(existsSync(argsFile)).toBe(true); // the child really ran
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).not.toBe("not implemented");
  });

  it("AC-3.3 hang past timeout: error result and child is killed", async () => {
    const pidFile = join(tmp, "pid");
    setEnv({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_PID_FILE: pidFile });
    const t0 = Date.now();
    const r = await spawnClaude(FAKE, [], JSON.stringify(context), 500);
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
    await spawnClaude(FAKE, [], JSON.stringify(context), 300);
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
});
