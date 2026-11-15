// Dispatcher for the offline lab: `npm run lab -- <command>`.

import { spawn, type SpawnOptions } from "node:child_process";
import { mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nextRunId } from "./git";
import { labDir } from "./paths";
import { acquireLock, findUnfinished, loadState, releaseLock, readLeaderboardTop, readStatus, saveState } from "./state";

const COMMANDS = new Map<string, string>([
  ["scenarios", "build deterministic scenarios from the snapshot"],
  ["snapshot", "capture the planner state as a reusable snapshot"],
  ["run", "start a lab run from a scenario"],
  ["status", "show lab runs and their state"],
  ["stop", "stop a running lab run"],
  ["promote", "promote a lab run result"],
]);

const usage = (): string =>
  [
    "Usage: npm run lab -- <command> [args]",
    "",
    "Commands:",
    ...[...COMMANDS].map(([name, desc]) => `  ${name.padEnd(9)} ${desc}`),
    "",
    "Options:",
    "  -h, --help  show this help",
  ].join("\n");


export function labStatus(dir: string, o: { json: boolean }): string {
  const cur = findCurrent(dir);
  if (!cur) return o.json ? JSON.stringify({ status: null, top5: [] }) : "no lab runs yet";
  const status = readStatus(dir, cur);
  let top5: ReturnType<typeof readLeaderboardTop> = [];
  try { top5 = readLeaderboardTop(dir, cur, 5); } catch { /* no leaderboard yet */ }
  if (o.json) return JSON.stringify({ status, top5 }, null, 2);
  return [`run ${status.run_id}: ${status.state}, round ${status.round}, step ${status.step}, pid ${status.pid}, phase ${status.phase}`, `branch ${status.branch}, heartbeat ${status.heartbeat}`,
    ...(status.last_error ? [`last error: ${status.last_error}`] : []), "top candidates:", ...top5.map((r) => `  ${r.candidate} quality ${r.quality} (round ${r.round})`)].join("\n");
}

const findCurrent = (dir: string): string | null => { try { return readFileSync(join(dir, "current"), "utf8").trim() || null; } catch { return null; } };

// Signals only a pid that the run's own status vouches for: same pid, and a heartbeat (30 s cadence) not older than 5 min, so a recycled pid is never hit.
export async function labStop(dir: string): Promise<{ stopped: boolean; runId?: string }> {
  const id = findUnfinished(dir);
  const pid = Number((() => { try { return readFileSync(join(dir, "lock"), "utf8"); } catch { return ""; } })());
  if (!id || !pid) return { stopped: false };
  let st; try { st = readStatus(dir, id); } catch { return { stopped: false }; }
  if (st.pid !== pid || Date.now() - Date.parse(st.heartbeat) > 300_000) return { stopped: false };
  saveState(dir, id, { ...loadState(dir, id), stop_request: true });
  try { process.kill(pid, "SIGTERM"); } catch { return { stopped: false }; }
  return { stopped: true, runId: id };
}

type Spawner = (cmd: string, args: string[], opts: SpawnOptions) => { pid?: number; unref(): void };
const numOpt = (flag: string, v: string | undefined, integer: boolean) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) throw new Error(`--${flag} must be a positive ${integer ? "integer" : "number"}, got "${v}"`);
  return n;
};

export async function labRun(argv: string[], env: NodeJS.ProcessEnv, spawner: Spawner = spawn as Spawner, signal?: AbortSignal): Promise<{ runId: string; pid: number }> {
  const { values } = parseArgs({ args: argv.slice(1), strict: true, options: { foreground: { type: "boolean" }, new: { type: "boolean" }, "max-rounds": { type: "string" }, "max-hours": { type: "string" } } });
  const maxRounds = numOpt("max-rounds", values["max-rounds"], true), maxHours = numOpt("max-hours", values["max-hours"], false);
  const checkout = env.LAB_CHECKOUT ?? process.cwd();
  const dir = labDir();
  if (values.foreground) {
    const { runLab } = await import("./loop");
    const r = await runLab({ checkout, labDir: dir, newRun: values.new, maxRounds, maxHours, signal });
    return { runId: r.runId, pid: process.pid };
  }
  // Probe the lock before spawning; the child takes it itself, so release at once.
  const lock = acquireLock(dir, process.pid);
  if (!lock.ok) throw new Error(`lab is already running (lock holder pid ${lock.holder})`);
  releaseLock(dir, process.pid);
  const runId = (!values.new && findUnfinished(dir)) || nextRunId(checkout, dir, new Date().toISOString().slice(0, 10), { origin: "origin" });
  mkdirSync(join(dir, "runs", runId), { recursive: true });
  const fd = openSync(join(dir, "runs", runId, "lab.log"), "a");
  const child = spawner(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...argv.slice(0, 1), "--foreground", ...argv.slice(1)], { detached: true, stdio: ["ignore", fd, fd], env: { ...env, LAB_DIR: dir } });
  child.unref();
  return { runId, pid: child.pid ?? 0 };
}

const main = async (): Promise<never> => {
  const [cmd] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") { console.log(usage()); process.exit(0); }
  if (!COMMANDS.has(cmd)) { console.error(`unknown command: ${cmd}`); console.error(usage()); process.exit(1); }
  const rest = process.argv.slice(3);
  try {
    if (cmd === "snapshot") {
      const { values } = parseArgs({ args: rest, options: { from: { type: "string" }, user: { type: "string" } }, strict: true });
      const { runSnapshot } = await import("./snapshot");
      const r = await runSnapshot(values);
      console.log(`snapshot written for user ${r.userId} (source ${r.source}) -> ${r.path}`);
    } else if (cmd === "scenarios") {
      const { buildScenarios } = await import("./scenarios");
      const list = await buildScenarios();
      console.log(`${list.length} scenarios written (${list.filter((s) => s.set === "heldout").length} held out)`);
    } else if (cmd === "status") {
      console.log(labStatus(labDir(), { json: rest.includes("--json") }));
    } else if (cmd === "stop") {
      const r = await labStop(labDir());
      console.log(r.stopped ? `stop requested for ${r.runId}` : "no running lab run");
    } else if (cmd === "run") {
      const ac = new AbortController();
      for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { if (!ac.signal.aborted) ac.abort(); }) // a second signal must not kill the run mid-cleanup;
      const r = await labRun(process.argv.slice(2), process.env, spawn as Spawner, ac.signal);
      console.log(rest.includes("--foreground") ? `run ${r.runId} finished` : `run ${r.runId} started, pid ${r.pid}, log ${join(labDir(), "runs", r.runId, "lab.log")}`);
    } else {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { run: { type: "string" } }, strict: true });
      const round = Number(positionals[0]);
      const runId = values.run ?? findCurrent(labDir());
      if (!Number.isInteger(round) || round < 1 || !runId) throw new Error("usage: lab promote <round> [--run <id>]");
      const { promote } = await import("./promote");
      const r = await promote({ checkout: process.env.LAB_CHECKOUT ?? process.cwd(), labDir: labDir(), runId, round });
      console.log(`${r.branch}\n${r.url}`);
    }
    process.exit(0);
  } catch (e) {
    console.error(`${cmd}: ${(e as Error).message}`);
    process.exit(1);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
