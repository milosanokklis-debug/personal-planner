// Lab spawn of the claude CLI: lab-owned HOME, real config dir, rate-limit back-off. Never the app's spawnClaude (it hardcodes env/cwd).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { envelopeValue, isolationArgs } from "@/lib/agent/cli";
import { labDir } from "./paths";

export type LabEvent = { agent: string; model: string; cost_usd: number; tokens: { input: number; output: number; cache_read: number; cache_creation: number }; ms: number; ok: boolean; rate_limited?: boolean };
export type LabClaudeOpts = { model: string; prompt?: string; stdin: string; schema?: object; cwd: string; tools?: string; permissionMode?: string; allowedTools?: string[]; disallowedTools?: string[]; timeoutMs: number; agent?: string; bin?: string; extraEnv?: Record<string, string>; signal?: AbortSignal; onEvent?: (e: LabEvent) => void };
export type LabClaudeResult = { ok: boolean; value: unknown; usage?: { cost_usd: number; tokens: LabEvent["tokens"] }; error?: string; rateLimited: boolean };

export const MAX_BACKOFF = 30 * 60_000;
export const RATE = /rate.?limit|usage limit|hit your limit|\b429\b|overloaded/i;
type Run = { code: number | null; out: string; err: string; timedOut: boolean; spawnError?: string };

function run(bin: string, args: string[], input: string, o: LabClaudeOpts): Promise<Run> {
  return new Promise((resolve) => {
    const home = join(labDir(), "claude-home");
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const cfg = process.env.LAB_CLAUDE_CONFIG_DIR ?? (process.env.HOME ? join(process.env.HOME, ".claude") : "");
    if (!isAbsolute(cfg)) throw new Error("CLAUDE_CONFIG_DIR would be relative: set HOME or LAB_CLAUDE_CONFIG_DIR to an absolute path");
    // extraEnv goes first so HOME and CLAUDE_CONFIG_DIR cannot be overridden by callers.
    const env = { ...o.extraEnv, CLAUDE_CONFIG_DIR: cfg, HOME: home } as unknown as NodeJS.ProcessEnv;
    for (const k of ["PATH", "LANG", "TMPDIR"]) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    const child: ChildProcessWithoutNullStreams = spawn(bin, args, { cwd: o.cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", timedOut = false;
    const kill = () => { try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    child.stdin.on("error", () => {});
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: null, out, err, timedOut, spawnError: e.message }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err, timedOut }); });
    child.stdin.end(input);
  });
}

/** Resolves false when aborted during the wait. */
export const sleep = (ms: number, signal?: AbortSignal) => new Promise<boolean>((resolve) => {
  if (signal?.aborted) return resolve(false);
  const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(true); }, ms);
  const onAbort = () => { clearTimeout(t); resolve(false); };
  signal?.addEventListener("abort", onAbort, { once: true });
});

export async function spawnLabClaude(o: LabClaudeOpts): Promise<LabClaudeResult> {
  const bin = o.bin ?? process.env.LAB_CLAUDE_BIN ?? "claude";
  const iso = isolationArgs();
  const args = [
    ...iso, ...(iso.includes("--no-session-persistence") ? [] : ["--no-session-persistence"]),
    "--print", "--output-format", "json", "--model", o.model, "--tools", o.tools ?? "",
    ...(o.permissionMode ? ["--permission-mode", o.permissionMode] : []),
    ...(o.allowedTools ? ["--allowedTools", ...o.allowedTools] : []), ...(o.disallowedTools ? ["--disallowedTools", ...o.disallowedTools] : []),
    ...(o.schema ? ["--json-schema", JSON.stringify(o.schema)] : []),
  ];
  const input = [o.prompt, o.stdin].filter(Boolean).join("\n\n");
  const base = Number(process.env.LAB_BACKOFF_MS) || 60_000;
  for (let attempt = 0; ; attempt++) {
    const t0 = Date.now();
    const r = await run(bin, args, input, o);
    let env: { api_error_status?: unknown } = {};
    try { env = JSON.parse(r.out) ?? {}; } catch { /* not JSON */ }
    const v = r.code === 0 && !r.timedOut ? envelopeValue(r.out, o.model) : undefined;
    const u = v?.usage as { cost_usd?: number; input_tokens?: number; output_tokens?: number; cache_read_tokens?: number; cache_creation_tokens?: number } | undefined;
    const usage = { cost_usd: u?.cost_usd ?? 0, tokens: { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cache_read: u?.cache_read_tokens ?? 0, cache_creation: u?.cache_creation_tokens ?? 0 } };
    const ok = v?.ok === true;
    const rateLimited = !ok && ([429, 529].includes(Number(env.api_error_status)) || (!r.timedOut && RATE.test(`${r.out}\n${r.err}`)));
    o.onEvent?.({ agent: o.agent ?? "lab", model: o.model, ...usage, ms: Date.now() - t0, ok, ...(rateLimited ? { rate_limited: true } : {}) });
    if (ok) return { ok, value: v!.value, usage, rateLimited: false };
    const error = r.spawnError ?? (r.timedOut ? `claude timed out after ${o.timeoutMs}ms` : v && !v.ok ? v.error : `claude exited with code ${r.code}: ${r.err.trim().slice(0, 300)}`);
    if (!rateLimited) return { ok: false, value: null, usage, error, rateLimited: false };
    if (!(await sleep(Math.min(base * 2 ** attempt, MAX_BACKOFF), o.signal))) return { ok: false, value: null, usage, error: "aborted while rate limited", rateLimited: true };
  }
}
