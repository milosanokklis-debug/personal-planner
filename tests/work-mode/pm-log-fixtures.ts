import type { BoardInfo, PmHealth, PmLogEntry } from "@ops-hub/client";
import type { BoardLogData } from "@/lib/ops/pm-log-shape";

export const NOW = "2026-12-28T12:00:00.000Z";
export const ago = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();

type State = NonNullable<PmHealth["state"]>;
const IDLE: State = { running: null, waiting: null, runs: 3, runs_day: "2026-12-28", limit: 20, hold: null };
export const running = (min: number): State["running"] => ({ event: "failed:j1", kind: "failed", line: "Job j1 failed.", job_id: "j1", since: ago(min) });
export const waiting = (min: number | null, count = 1): State["waiting"] => ({ count, kind: "failed", line: "Job j2 failed.", since: min === null ? null : ago(min) });
export const health = (state: Partial<State> | null = {}, o: Partial<PmHealth> = {}): PmHealth => ({
  state: state && { ...IDLE, ...state }, reported_at: ago(1), device_seen_at: ago(1), last_run: { started_at: ago(50), ended_at: ago(45), outcome: "done" }, ...o,
});
export const UNRECORDED = health(null, { reported_at: null, device_seen_at: null, last_run: null });

/** An entry `100 - seq` minutes old, so a higher seq is newer. */
export const entry = (seq: number, o: Partial<PmLogEntry> = {}): PmLogEntry => ({
  seq, board_id: "A", at: ago(100 - seq), source: "action", job_id: null, text: `manager: entry ${seq}`, actor: "device:pc", step: null, event: null, kind: null, run_key: null,
  outcome: null, started_at: null, acted: null, read_at: null, reply_to: null, proposal: null, ...o,
});
export const step = (seq: number, name: NonNullable<PmLogEntry["step"]>, o: Partial<PmLogEntry> = {}) =>
  entry(seq, { source: "event", step: name, event: "failed:j1", kind: "failed", job_id: "j1", text: "Job j1 failed.", actor: null, ...o });
export const message = (seq: number, text: string, o: Partial<PmLogEntry> = {}) => entry(seq, { source: "message", text, actor: "person:owner", ...o });

export const boardInfo = (id: string): BoardInfo => ({ id, lane: "work", kind: "project", name: `Board ${id}`, mode: "managed", goal: "Old goal", state: "active" });
export const boardLog = (entries: PmLogEntry[], o: Partial<BoardLogData> = {}): BoardLogData => ({
  board: boardInfo("A"), health: health(), entries: entries.toSorted((a, b) => b.seq - a.seq), older: null, newest: String(Math.max(0, ...entries.map((e) => e.seq))), readAt: NOW, ...o,
});
