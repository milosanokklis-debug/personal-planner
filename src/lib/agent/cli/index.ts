import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const str = (max: number) => ({ type: "string", maxLength: max });
const date = { type: "string", format: "date-time" };

type Obj = Record<string, unknown>;
export const obj = (v: unknown, p: string): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${p} must be an object`);
  return v as Obj;
};
export const arr = (v: unknown, p: string, max = Infinity): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`${p} must be an array`);
  if (v.length > max) throw new Error(`${p} has more than ${max} items`);
  return v;
};

const MAX_OUT = 5 * 1024 * 1024;
const MAX_ERR = 64 * 1024;
/** Dedicated Claude config dir for backend spawns: never the host's own ~/.claude or the parent's CLAUDE_CONFIG_DIR. */
function claudeConfigDir(): string {
  const set = process.env.PLANNER_CLAUDE_CONFIG_DIR;
  if (set) return resolve(set);
  const db = process.env.DATABASE_PATH;
  const dir = db && db !== ":memory:" ? dirname(db) : ".";
  return resolve(dir === "." && (!db || db === ":memory:") ? "data" : dir, "claude");
}

/** Flags on every spawn so no user/project settings, skills, commands, plugins-by-config or MCP servers load. No --bare: it needs an API key, the app uses the subscription login. */
export function isolationArgs(): string[] {
  return [
    "--setting-sources", "",
    "--disable-slash-commands",
    "--strict-mcp-config",
    "--mcp-config", JSON.stringify({ mcpServers: {} }),
    ...(process.env.PLANNER_CLAUDE_NO_PERSIST === "1" ? ["--no-session-persistence"] : []),
  ];
}

/** Allowlist env: PATH, LANG, TMPDIR (+ FAKE_CLAUDE_* for non-default bins), app-owned HOME and CLAUDE_CONFIG_DIR. */
export function childEnv(bin: string): NodeJS.ProcessEnv {
  const keep = bin === "claude" ? /^(PATH|LANG|TMPDIR)$/ : /^(PATH|LANG|TMPDIR|FAKE_CLAUDE_.*)$/;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.test(k))) as NodeJS.ProcessEnv;
  const cfg = claudeConfigDir();
  env.CLAUDE_CONFIG_DIR = cfg;
  env.HOME = homeDir();
  return env;
}

/** Child HOME: PLANNER_CLAUDE_HOME when set (nothing is created in the config dir), else <config>/home. */
const homeDir = () => (process.env.PLANNER_CLAUDE_HOME ? resolve(process.env.PLANNER_CLAUDE_HOME) : join(claudeConfigDir(), "home"));

function ensureHome(): void {
  mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
}

type Spawned = { ok: true; stdout: string } | { ok: false; error: string };

export async function spawnClaude(bin: string, args: string[], input: string, timeoutMs: number): Promise<Spawned> {
  let cwd: string;
  try {
    ensureHome();
    cwd = await mkdtemp(join(tmpdir(), "planner-agent-"));
  } catch (e) {
    return { ok: false, error: `could not prepare claude dirs: ${String(e)}` };
  }
  try {
    return await new Promise<Spawned>((resolve) => {
      let done = false;
      let out = "";
      let err = "";
      let timedOut = false;
      let killTimer: NodeJS.Timeout | undefined;
      const finish = (r: Spawned) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(killTimer);
        resolve(r);
      };
      let child: ReturnType<typeof spawn>;
      try {
        // spawn runs without a shell by default; args are never shell-interpreted
        child = spawn(bin, args, { cwd, env: childEnv(bin), detached: true, stdio: ["pipe", "pipe", "pipe"] });
      } catch (e) {
        return resolve({ ok: false, error: `could not start claude: ${String(e)}` });
      }
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          child.kill(sig);
        }
      };
      const abort = (error: string) => {
        killGroup("SIGKILL");
        finish({ ok: false, error });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup("SIGTERM");
        killTimer = setTimeout(() => abort(`claude timed out after ${timeoutMs}ms`), 1000);
      }, timeoutMs);
      child.stdout!.setEncoding("utf8").on("data", (d: string) => {
        out += d;
        if (out.length > MAX_OUT) abort("claude output too large");
      });
      child.stderr!.setEncoding("utf8").on("data", (d: string) => {
        err += d;
        if (err.length > MAX_ERR) abort("claude stderr too large");
      });
      child.stdin!.on("error", () => {});
      child.on("error", (e) => finish({ ok: false, error: `could not run claude: ${e.message}` }));
      child.on("close", (code) => {
        if (timedOut) return finish({ ok: false, error: `claude timed out after ${timeoutMs}ms` });
        if (code !== 0) return finish({ ok: false, error: `claude exited with code ${code}: ${err.trim().slice(0, 300)}` });
        finish({ ok: true, stdout: out });
      });
      child.stdin!.end(input);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export const claudeBin = (bin?: string) => bin ?? (process.env.PLANNER_CLAUDE_BIN || "claude");

const CHAT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    reply: { type: "string", minLength: 1, maxLength: 4000 },
    sessions: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        properties: { title: { ...str(120), minLength: 1 }, start: date, end: date },
        required: ["title", "start", "end"],
      },
    },
  },
  required: ["reply"],
};

type ChatCliResult = { ok: true; value: unknown } | { ok: false; error: string };

/** One chat turn through the claude CLI. No tools, no subagents; the prompt goes on stdin only. */
export async function runClaudeChat(opts: {
  bin?: string;
  system: string;
  messages: { role: string; content: string }[];
  timeoutMs?: number;
}): Promise<ChatCliResult> {
  const args = [
    "-p", "Answer the conversation on stdin as the planning assistant. Output only the JSON object.",
    "--model", "sonnet",
    "--output-format", "json",
    "--tools", "",
    ...isolationArgs(),
    "--json-schema", JSON.stringify(CHAT_JSON_SCHEMA),
  ];
  const input = `${opts.system}\n\nConversation (oldest first):\n${opts.messages.map((m) => `[${m.role}] ${m.content}`).join("\n")}`;
  const r = await spawnClaude(claudeBin(opts.bin), args, input, opts.timeoutMs ?? 120000);
  if (!r.ok) return { ok: false, error: r.error };
  let env: unknown;
  try {
    env = JSON.parse(r.stdout);
  } catch {
    return { ok: false, error: "claude output was not JSON" };
  }
  if (typeof env !== "object" || env === null) return { ok: false, error: "claude output was not an object" };
  const e = env as Obj;
  if (e.is_error === true || (typeof e.subtype === "string" && e.subtype !== "success")) return { ok: false, error: "claude reported an error" };
  if (e.structured_output !== undefined && e.structured_output !== null) return { ok: true, value: e.structured_output };
  if (typeof e.result !== "string") return { ok: false, error: "claude output had no result" };
  return { ok: true, value: e.result };
}

/** Unwraps a claude --output-format json envelope to its structured_output or parsed result text. */
export type Usage = { cost_usd: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_creation_tokens: number; model?: string };
type Unwrapped = { ok: true; value: unknown; usage?: Usage } | { ok: false; error: string; usage?: Usage };

/** Only when the caller names the model: other envelope callers keep their exact result shape. */
const usageOf = (e: Obj, model?: string): Usage | undefined => {
  if (!model) return undefined;
  const u = e.usage as Obj | undefined;
  if (typeof e.total_cost_usd !== "number" && !u) return undefined;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return {
    cost_usd: n(e.total_cost_usd), input_tokens: n(u?.input_tokens), output_tokens: n(u?.output_tokens),
    cache_read_tokens: n(u?.cache_read_input_tokens), cache_creation_tokens: n(u?.cache_creation_input_tokens), ...(model ? { model } : {}),
  };
};

export function envelopeValue(stdout: string, model?: string): Unwrapped {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    return { ok: false, error: "claude output was not JSON" };
  }
  if (typeof env !== "object" || env === null) return { ok: false, error: "claude output was not an object" };
  const e = env as Obj;
  const usage = usageOf(e, model);
  if (e.is_error === true || (typeof e.subtype === "string" && e.subtype !== "success")) {
    return { ok: false, usage, error: `claude reported an error: ${typeof e.result === "string" ? e.result : String(e.subtype)}` };
  }
  if (e.structured_output !== undefined && e.structured_output !== null) return { ok: true, value: e.structured_output, usage };
  if (typeof e.result !== "string") return { ok: false, usage, error: "claude output had no result" };
  let t = e.result.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence) t = fence[1];
  try {
    return { ok: true, value: JSON.parse(t), usage };
  } catch {
    return { ok: false, usage, error: "claude result was not valid JSON" };
  }
}

/** True when the claude binary can be found (absolute/relative path or on PATH). Checked lazily per call. */
export function cliAvailable(): boolean {
  const b = claudeBin();
  const ok = (p: string) => {
    try {
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (b.includes("/")) return ok(b);
  return (process.env.PATH ?? "").split(delimiter).some((d) => d && ok(join(d, b)));
}
