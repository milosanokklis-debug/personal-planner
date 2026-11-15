// RED tests for lab/state.ts (AC-8.1, AC-8.5): lock, run state, status/heartbeat, events, leaderboard.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const load = () => import(/* @vite-ignore */ join(PW, "lab/state.ts"));

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "state-")); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

const deadPid = () => spawnSync(process.execPath, ["-e", "0"]).pid as number;
const run = (id = "r1") => join(dir, "runs", id);
const status = (o: object = {}) => ({
  state: "running", run_id: "r1", round: 2, step: "build", pid: process.pid, phase: "A",
  cost_so_far: { candidate: 1, overhead: 0.5 }, heartbeat: new Date().toISOString(), last_error: null, branch: "lab/r1", ...o,
});
const row = (o: object = {}) => ({
  round: 1, candidate: "c1", quality: 0.5, metrics: { m: 1 }, critic_mean: null, cost_usd: 0.1, gate: "pass", phase: "A", best: false, ...o,
});

describe("AC-8.1 lock", () => {
  it("only one of two acquires wins; holder reported", async () => {
    const { acquireLock } = await load();
    expect(acquireLock(dir, process.pid)).toEqual({ ok: true });
    expect(acquireLock(dir, process.ppid)).toEqual({ ok: false, holder: process.pid });
    expect(readFileSync(join(dir, "lock"), "utf8").trim()).toBe(String(process.pid));
  });
  it("release removes only own lock", async () => {
    const { acquireLock, releaseLock } = await load();
    acquireLock(dir, process.pid);
    releaseLock(dir, process.pid + 1);
    expect(existsSync(join(dir, "lock"))).toBe(true);
    releaseLock(dir, process.pid);
    expect(existsSync(join(dir, "lock"))).toBe(false);
  });
});

describe("AC-8.5 stale lock and state", () => {
  it("takes over a lock held by a dead pid", async () => {
    const { acquireLock } = await load();
    const dead = deadPid();
    writeFileSync(join(dir, "lock"), String(dead));
    expect(acquireLock(dir, process.pid)).toEqual({ ok: true });
    expect(readFileSync(join(dir, "lock"), "utf8").trim()).toBe(String(process.pid));
  });
  it("round-trips RunState via atomic write", async () => {
    const { saveState, loadState } = await load();
    const s = {
      run_id: "r1", branch: "lab/r1", rubric_hash: "h", round: 3, phase: { phase: "B" }, best: { round: 2, quality: 0.7, commit: "abc" },
      reliableStreak: 2, cost: { candidate: 1, overhead: 2 }, started_at: "2026-01-01T00:00:00Z", stop_request: true,
    };
    saveState(dir, "r1", s);
    expect(loadState(dir, "r1")).toEqual(s);
    expect(existsSync(join(run(), "state.json"))).toBe(true);
    expect(existsSync(join(run(), "state.json.tmp"))).toBe(false);
  });
  it("findUnfinished follows current unless status is done", async () => {
    const { findUnfinished, setCurrent, writeStatus } = await load();
    expect(findUnfinished(dir)).toBeNull();
    setCurrent(dir, "r1");
    writeStatus(dir, "r1", status({ state: "stopped" }));
    expect(findUnfinished(dir)).toBe("r1");
    writeStatus(dir, "r1", status({ state: "done" }));
    expect(findUnfinished(dir)).toBeNull();
  });
});

describe("AC-8.1 status, heartbeat, events", () => {
  it("writeStatus/readStatus keep all fields", async () => {
    const { writeStatus, readStatus } = await load();
    writeStatus(dir, "r1", status());
    const got = readStatus(dir, "r1");
    for (const k of Object.keys(status())) expect(got).toHaveProperty(k);
    expect(JSON.parse(readFileSync(join(run(), "status.json"), "utf8")).state).toBe("running");
  });
  it("heartbeat refreshes until stopped", async () => {
    const { startHeartbeat, readStatus, writeStatus } = await load();
    vi.useFakeTimers();
    const old = "2020-01-01T00:00:00.000Z";
    writeStatus(dir, "r1", status({ heartbeat: old }));
    const stop = startHeartbeat(dir, "r1", () => status({ heartbeat: old }), 100);
    vi.advanceTimersByTime(250);
    const hb = readStatus(dir, "r1").heartbeat;
    expect(hb).not.toBe(old);
    stop();
    writeStatus(dir, "r1", status({ heartbeat: old }));
    vi.advanceTimersByTime(500);
    expect(readStatus(dir, "r1").heartbeat).toBe(old);
  });
  it("appendEvent accumulates lines with ts, earlier lines untouched", async () => {
    const { appendEvent } = await load();
    appendEvent(dir, "r1", { type: "a" });
    const first = readFileSync(join(run(), "events.jsonl"), "utf8");
    appendEvent(dir, "r1", { type: "b" });
    const all = readFileSync(join(run(), "events.jsonl"), "utf8");
    expect(all.startsWith(first)).toBe(true);
    const lines = all.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.type)).toEqual(["a", "b"]);
    expect(lines.every((l) => typeof l.ts === "string")).toBe(true);
  });
});

describe("AC-8.1 leaderboard", () => {
  it("writes json (all rows) and md (best flagged); top n among gate passes", async () => {
    const { writeLeaderboard, readLeaderboardTop } = await load();
    const rows = [
      row({ candidate: "lo", quality: 0.2 }),
      row({ candidate: "hi", quality: 0.9, best: true }),
      row({ candidate: "bad", quality: 0.99, gate: "fail" }),
      row({ candidate: "mid", quality: 0.5 }),
    ];
    mkdirSync(run(), { recursive: true });
    writeLeaderboard(dir, "r1", rows);
    expect(JSON.parse(readFileSync(join(run(), "leaderboard.json"), "utf8"))).toHaveLength(4);
    const md = readFileSync(join(run(), "leaderboard.md"), "utf8");
    expect(md).toContain("|");
    expect(md).toContain("hi");
    expect(readLeaderboardTop(dir, "r1", 2).map((r: { candidate: string }) => r.candidate)).toEqual(["hi", "mid"]);
  });
});

describe("review fixes: lock takeover", () => {
  it("racing takeovers of a stale lock: exactly one wins", async () => {
    const { spawn } = await import("node:child_process");
    writeFileSync(join(dir, "lock"), String(deadPid()));
    const at = Date.now() + 5000;
    const code = `(async()=>{const {acquireLock}=await import(${JSON.stringify(join(PW, "lab/state.ts"))});while(Date.now()<${at});console.log(JSON.stringify(acquireLock(${JSON.stringify(dir)},process.pid)));await new Promise(r=>setTimeout(r,2500));})()`;
    const outs = await Promise.all(Array.from({ length: 4 }, () => new Promise<string>((res) => {
      const c = spawn(join(PW, "node_modules/.bin/tsx"), ["-e", code], { cwd: PW });
      let o = ""; c.stdout.on("data", (d) => (o += d)); c.on("close", () => res(o));
    })));
    expect(outs.filter((o) => o.includes('"ok":true'))).toHaveLength(1);
  }, 30_000);

  it("a garbage pid is stale only once the lock file is a few seconds old", async () => {
    const { acquireLock } = await load();
    const { utimesSync } = await import("node:fs");
    writeFileSync(join(dir, "lock"), "");
    expect(acquireLock(dir, process.pid).ok).toBe(false);
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(dir, "lock"), old, old);
    expect(acquireLock(dir, process.pid)).toEqual({ ok: true });
  });
});
