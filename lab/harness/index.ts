// Runs a candidate over scenarios, one subprocess per scenario. Never throws for a scenario failure.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { readCandidate } from "../candidate";
import { assertId, labDir, scenariosDir } from "../paths";
import type { Scenario } from "../scenarios";

export type RunOpts = { worktree: string; outDir: string; env?: NodeJS.ProcessEnv; concurrency?: number; timeoutMs?: number; signal?: AbortSignal };
export type RunResult = { scenario: string; status: "ok" | "skipped" | "error" | "timeout"; [k: string]: unknown };

const fail = (scenario: string, status: "error" | "timeout", error: string): RunResult => ({
  scenario, status, error, calendar: [], validation: [], questions: [], warnings: [], wall_ms: 0, usage: {},
});

/** Kill the process tree, including descendants that started their own process group (the planner spawns claude detached). */
function killTree(pid: number): void {
  const kids = new Map<number, number[]>();
  try {
    for (const l of execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" }).split("\n")) {
      const [c, par] = l.trim().split(/\s+/).map(Number);
      if (c) kids.set(par, [...(kids.get(par) ?? []), c]);
    }
  } catch { /* no ps: group kill only */ }
  const all: number[] = [];
  const walk = (p: number) => { for (const c of kids.get(p) ?? []) { all.push(c); walk(c); } };
  walk(pid);
  for (const x of all) try { process.kill(x, "SIGKILL"); } catch { /* gone */ }
  try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ }
}

export async function runCandidate(candidateDir: string, scenarios: Scenario[], o: RunOpts): Promise<RunResult[]> {
  const cand = resolve(candidateDir);
  const m = await readCandidate(cand);
  if (isAbsolute(m.instructionsDir) || m.instructionsDir.split(/[\\/]/).includes("..")) {
    throw new Error(`invalid instructionsDir: ${JSON.stringify(m.instructionsDir)} (must be relative with no ".." segment)`);
  }
  // Default: the planner's claude runs with the lab's login (LAB_CLAUDE_CONFIG_DIR, else ~/.claude), a private HOME and no saved sessions.
  const e = process.env;
  const env0 = o.env ?? {
    ...e,
    PLANNER_CLAUDE_CONFIG_DIR: e.LAB_CLAUDE_CONFIG_DIR || e.PLANNER_CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    PLANNER_CLAUDE_HOME: e.PLANNER_CLAUDE_HOME || join(labDir(), "claude-home"),
    PLANNER_CLAUDE_NO_PERSIST: "1",
    PLANNER_CLAUDE_BIN: e.LAB_CLAUDE_BIN || e.PLANNER_CLAUDE_BIN || "claude",
  };
  const timeoutMs = o.timeoutMs ?? 600_000;

  const one = async (s: Scenario): Promise<RunResult> => {
    try {
      assertId(s.id);
    } catch (e) {
      // Id is unsafe as a path segment: record the error without building any path from it or writing a result file.
      return fail(String(s.id), "error", (e as Error).message);
    }
    if (o.signal?.aborted) return fail(s.id, "error", "aborted");
    const out = join(o.outDir, s.id);
    mkdirSync(out, { recursive: true });
    const tmp = mkdtempSync(join(tmpdir(), "lab-run-"));
    const resultFile = join(out, "result.json");
    const t0 = Date.now();
    let status = "error" as "error" | "timeout";
    let error = "";
    try {
      const scDir = s.dir ?? join(scenariosDir(), s.id);
      const dbPath = join(tmp, "db.sqlite");
      copyFileSync(join(scDir, "db.sqlite"), dbPath);
      const args = ["--no-install", "tsx", "lab/harness/run-one.ts", "--scenario", join(scDir, "scenario.json"), "--manifest", join(cand, "manifest.json"), "--out", resultFile];
      await new Promise<void>((done) => {
        const env = { ...env0, DATABASE_PATH: dbPath, PLANNER_INSTRUCTIONS_DIR: join(cand, m.instructionsDir), PLANNER_CLAUDE_NO_PERSIST: "1" };
        const p = spawn("npx", args, { cwd: o.worktree, env, detached: true, stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        p.stderr!.on("data", (d: Buffer) => { stderr = (stderr + d).slice(-500); });
        const timer = setTimeout(() => {
          status = "timeout";
          killTree(p.pid!);
        }, timeoutMs);
        const onAbort = () => killTree(p.pid!);
        o.signal?.addEventListener("abort", onAbort, { once: true });
        p.on("close", (code) => { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); if (status !== "timeout") error = `exit ${code}: ${stderr.trim()}`; done(); });
        p.on("error", (e) => { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); error = e.message; done(); });
      });
      if (status !== "timeout") {
        try { return JSON.parse(readFileSync(resultFile, "utf8")) as RunResult; } catch { /* no result: error below */ }
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    const r = { ...fail(s.id, status, error), wall_ms: Date.now() - t0 };
    writeFileSync(resultFile, JSON.stringify(r, null, 2));
    return r;
  };

  const results: RunResult[] = new Array(scenarios.length);
  let next = 0;
  const worker = async () => { for (let i = next++; i < scenarios.length; i = next++) results[i] = await one(scenarios[i]); };
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency ?? 2) }, worker));
  return results;
}
