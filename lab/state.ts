// Lab run state: single-holder lock, run/status/events/leaderboard files under <dir>/runs/<id>. Writes are atomic (tmp+rename) except appendEvent.
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertId } from "./paths";
import type { Candidate } from "./candidate";
import type { CalBlock } from "./score/gate";
import type { PhaseState } from "./phases";

export type LockResult = { ok: true } | { ok: false; holder: number };

export type RunState = {
  run_id: string; branch: string; /** HEAD of the checkout before the run worktree was added. */ base_commit?: string; rubric_hash: string; round: number; phase: PhaseState;
  best: { round: number; quality: number; commit: string } | null;
  reliableStreak: number; cost: { candidate: number; overhead: number }; started_at: string; stop_request: boolean;
  /** Loop memory: the best candidate, the round-1 critic anchor score, redacted tuning data for the builder. */
  parent?: Candidate; anchor?: number; tuning?: unknown[];
  /** Best candidate's calendar per scenario id; the next round's churn is measured against it. */
  prevPlans?: Record<string, CalBlock[]>;
  /** Ids of the tuning scenarios the last committed round used; a different set restarts the reliable streak. */
  tuningIds?: string[];
};

export type RunStatus = {
  state: string; run_id: string; round: number; step: string; pid: number; phase: string;
  cost_so_far: Record<string, number>; heartbeat: string; last_error: string | null; branch: string;
};

export type LeaderboardRow = {
  round: number; candidate: string; quality: number; metrics: Record<string, number | null>; critic_mean: number | null;
  cost_usd: number; gate: string; phase: string; best: boolean;
};

const runDir = (dir: string, id: string): string => join(dir, "runs", assertId(id));

const writeAtomic = (file: string, data: string): void => {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
};

const readText = (file: string): string | null => {
  try { return readFileSync(file, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
};

const unlinkIfExists = (file: string): void => {
  try { unlinkSync(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
};

// EPERM means the process exists but belongs to someone else, so it is alive.
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

const ageMs = (file: string): number => { try { return Date.now() - statSync(file).mtimeMs; } catch { return 0; } };
const create = (file: string, pid: number): boolean => {
  try { writeFileSync(file, String(pid), { flag: "wx" }); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; return false; }
};

export function acquireLock(dir: string, pid: number): LockResult {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "lock"), guard = `${file}.takeover`;
  const read = () => Number((readText(file) ?? "").trim());
  if (create(file, pid)) return { ok: true };
  const holder = read();
  // A garbage or empty pid may be a lock mid-write: stale only once it is a few seconds old.
  const staleNow = (h: number) => (Number.isInteger(h) && h > 0 ? !alive(h) : ageMs(file) > 5000);
  if (!staleNow(holder)) return { ok: false, holder };
  // Takeover is serialized by a mkdir guard, so two takers can never both delete and recreate.
  try { mkdirSync(guard); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    if (ageMs(guard) > 10_000) rmSync(guard, { recursive: true, force: true }); // taker died mid-takeover
    return { ok: false, holder };
  }
  try {
    const now = read();
    if (readText(file) !== null && !staleNow(now)) return { ok: false, holder: now }; // someone took it over first
    unlinkIfExists(file);
    return create(file, pid) ? { ok: true } : { ok: false, holder: read() };
  } finally { rmSync(guard, { recursive: true, force: true }); }
}

export function releaseLock(dir: string, pid: number): void {
  const file = join(dir, "lock");
  if ((readText(file) ?? "").trim() === String(pid)) unlinkIfExists(file);
}

export function saveState(dir: string, id: string, s: RunState): void {
  mkdirSync(runDir(dir, id), { recursive: true });
  writeAtomic(join(runDir(dir, id), "state.json"), JSON.stringify(s, null, 2));
}

export function loadState(dir: string, id: string): RunState {
  return JSON.parse(readFileSync(join(runDir(dir, id), "state.json"), "utf8")) as RunState;
}

export function setCurrent(dir: string, id: string): void {
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "current"), assertId(id));
}

// The current run is unfinished unless its status says "done". A run with no status yet counts as unfinished.
export function findUnfinished(dir: string): string | null {
  const cur = readText(join(dir, "current"));
  if (cur === null) return null;
  const id = cur.trim();
  const status = readText(join(runDir(dir, id), "status.json"));
  return status !== null && (JSON.parse(status) as RunStatus).state === "done" ? null : id;
}

export function writeStatus(dir: string, id: string, s: RunStatus): void {
  mkdirSync(runDir(dir, id), { recursive: true });
  writeAtomic(join(runDir(dir, id), "status.json"), JSON.stringify(s, null, 2));
}

export function readStatus(dir: string, id: string): RunStatus {
  return JSON.parse(readFileSync(join(runDir(dir, id), "status.json"), "utf8")) as RunStatus;
}

// Rewrites status every `everyMs` with a fresh heartbeat. Returns a stop function.
export function startHeartbeat(dir: string, id: string, snapshot: () => RunStatus, everyMs = 30_000): () => void {
  const timer = setInterval(() => writeStatus(dir, id, { ...snapshot(), heartbeat: new Date().toISOString() }), everyMs);
  return () => clearInterval(timer);
}

export function appendEvent(dir: string, id: string, e: Record<string, unknown>): void {
  mkdirSync(runDir(dir, id), { recursive: true });
  appendFileSync(join(runDir(dir, id), "events.jsonl"), `${JSON.stringify({ ...e, ts: new Date().toISOString() })}\n`);
}

export function writeLeaderboard(dir: string, id: string, rows: LeaderboardRow[]): void {
  mkdirSync(runDir(dir, id), { recursive: true });
  writeAtomic(join(runDir(dir, id), "leaderboard.json"), JSON.stringify(rows, null, 2));
  const header = "| round | candidate | quality | critic_mean | cost_usd | gate | phase | best |\n|---|---|---|---|---|---|---|---|\n";
  const body = [...rows].sort((a, b) => b.quality - a.quality)
    .map((r) => `| ${r.round} | ${r.candidate} | ${r.quality} | ${r.critic_mean ?? "-"} | ${r.cost_usd} | ${r.gate} | ${r.phase} | ${r.best ? "yes" : ""} |`)
    .join("\n");
  writeAtomic(join(runDir(dir, id), "leaderboard.md"), `${header}${body}\n`);
}

export function readLeaderboardTop(dir: string, id: string, n: number): LeaderboardRow[] {
  const rows = JSON.parse(readFileSync(join(runDir(dir, id), "leaderboard.json"), "utf8")) as LeaderboardRow[];
  return rows.filter((r) => r.gate === "pass").sort((a, b) => b.quality - a.quality).slice(0, n);
}
