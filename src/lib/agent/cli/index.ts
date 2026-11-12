import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

export type Plan = {
  sessions: {
    add: {
      goal_id: number | null;
      title: string;
      start: string;
      end: string;
      todos: {
        title: string;
        priority: number;
        explainer?: string;
        source_ref?: { type: "event" | "email"; id: string };
      }[];
    }[];
    move: { session_id: number; start: string; end: string }[];
    drop: { session_id: number }[];
  };
  memories: { kind: "decision" | "boundary" | "preference"; content: string }[];
  notes?: string;
};

export type PlanResult = { ok: true; plan: Plan } | { ok: false; error: string };

const str = (max: number) => ({ type: "string", maxLength: max });
const date = { type: "string", format: "date-time" };
const todoSchema = {
  type: "object",
  properties: {
    title: { ...str(200), minLength: 1 },
    priority: { type: "integer", minimum: 0, maximum: 3 },
    explainer: str(500),
    source_ref: {
      type: "object",
      properties: { type: { enum: ["event", "email"] }, id: { type: "string" } },
      required: ["type", "id"],
    },
  },
  required: ["title", "priority"],
};

export const PLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    sessions: {
      type: "object",
      properties: {
        add: {
          type: "array",
          items: {
            type: "object",
            properties: {
              goal_id: { type: ["integer", "null"] },
              title: { ...str(120), minLength: 1 },
              start: date,
              end: date,
              todos: { type: "array", maxItems: 10, items: todoSchema },
            },
            required: ["goal_id", "title", "start", "end", "todos"],
          },
        },
        move: {
          type: "array",
          items: {
            type: "object",
            properties: { session_id: { type: "integer" }, start: date, end: date },
            required: ["session_id", "start", "end"],
          },
        },
        drop: {
          type: "array",
          items: { type: "object", properties: { session_id: { type: "integer" } }, required: ["session_id"] },
        },
      },
      required: ["add", "move", "drop"],
    },
    memories: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        properties: { kind: { enum: ["decision", "boundary", "preference"] }, content: { ...str(500), minLength: 1 } },
        required: ["kind", "content"],
      },
    },
    notes: str(1000),
  },
  required: ["sessions", "memories"],
};

type Obj = Record<string, unknown>;
const obj = (v: unknown, p: string): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${p} must be an object`);
  return v as Obj;
};
const arr = (v: unknown, p: string, max = Infinity): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`${p} must be an array`);
  if (v.length > max) throw new Error(`${p} has more than ${max} items`);
  return v;
};
const text = (v: unknown, p: string, max: number): string => {
  if (typeof v !== "string" || v.length > max) throw new Error(`${p} must be a string of at most ${max} characters`);
  return v;
};
const int = (v: unknown, p: string, min = -Infinity, max = Infinity): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) throw new Error(`${p} must be an integer`);
  return v;
};
const when = (v: unknown, p: string): string => {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(v) : null;
  if (!m) throw new Error(`${p} must be an ISO date-time with Z or a numeric offset`);
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  const c = new Date(Date.UTC(y, mo - 1, d, h, mi, se));
  if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d || h > 23 || mi > 59 || se > 59 || Number.isNaN(Date.parse(v as string))) {
    throw new Error(`${p} is not a real date-time`);
  }
  return v as string;
};
const range = (start: string, end: string, p: string) => {
  if (Date.parse(end) <= Date.parse(start)) throw new Error(`${p}.end must be after start`);
};
const id = (v: unknown, p: string) => int(v, p, 1);
const nonEmpty = (v: unknown, p: string, max: number) => {
  const s = text(v, p, max);
  if (!s) throw new Error(`${p} must not be empty`);
  return s;
};

function parsePlan(input: unknown): Plan {
  const root = obj(input, "plan");
  const s = obj(root.sessions, "sessions");
  const add = arr(s.add, "sessions.add").map((x, i) => {
    const p = `sessions.add[${i}]`;
    const o = obj(x, p);
    const goal_id = o.goal_id === null ? null : id(o.goal_id, `${p}.goal_id`);
    const todos = arr(o.todos, `${p}.todos`, 10).map((t, j) => {
      const tp = `${p}.todos[${j}]`;
      const to = obj(t, tp);
      const todo: Plan["sessions"]["add"][number]["todos"][number] = {
        title: nonEmpty(to.title, `${tp}.title`, 200),
        priority: int(to.priority, `${tp}.priority`, 0, 3),
      };
      if (to.explainer !== undefined) todo.explainer = text(to.explainer, `${tp}.explainer`, 500);
      if (to.source_ref !== undefined) {
        const r = obj(to.source_ref, `${tp}.source_ref`);
        if (r.type !== "event" && r.type !== "email") throw new Error(`${tp}.source_ref.type must be event or email`);
        todo.source_ref = { type: r.type, id: text(r.id, `${tp}.source_ref.id`, 200) };
      }
      return todo;
    });
    const start = when(o.start, `${p}.start`);
    const end = when(o.end, `${p}.end`);
    range(start, end, p);
    return { goal_id, title: nonEmpty(o.title, `${p}.title`, 120), start, end, todos };
  });
  const move = arr(s.move, "sessions.move").map((x, i) => {
    const p = `sessions.move[${i}]`;
    const o = obj(x, p);
    const start = when(o.start, `${p}.start`);
    const end = when(o.end, `${p}.end`);
    range(start, end, p);
    return { session_id: id(o.session_id, `${p}.session_id`), start, end };
  });
  const drop = arr(s.drop, "sessions.drop").map((x, i) => {
    const p = `sessions.drop[${i}]`;
    return { session_id: id(obj(x, p).session_id, `${p}.session_id`) };
  });
  const memories = arr(root.memories, "memories", 5).map((x, i): Plan["memories"][number] => {
    const p = `memories[${i}]`;
    const o = obj(x, p);
    if (o.kind !== "decision" && o.kind !== "boundary" && o.kind !== "preference") {
      throw new Error(`${p}.kind must be decision, boundary or preference`);
    }
    return { kind: o.kind, content: nonEmpty(o.content, `${p}.content`, 500) };
  });
  const seen = new Set<number>();
  for (const x of [...move, ...drop]) {
    if (seen.has(x.session_id)) throw new Error(`session_id ${x.session_id} appears more than once in move/drop`);
    seen.add(x.session_id);
  }
  const plan: Plan = { sessions: { add, move, drop }, memories };
  if (root.notes !== undefined) plan.notes = text(root.notes, "notes", 1000);
  return plan;
}

export function validatePlan(input: unknown): PlanResult {
  try {
    return { ok: true, plan: parsePlan(input) };
  } catch (e) {
    return { ok: false, error: `invalid plan: ${e instanceof Error ? e.message : String(e)}` };
  }
}

const INSTRUCTIONS = [
  "You are the planner scheduling assistant. The JSON on stdin holds the current time, calendar events, to-dos, goals, sessions and memories.",
  "Propose study/work sessions to add, move or drop, with to-dos per session, and at most 5 memory proposals.",
  "For priority to-dos, get a 1-2 sentence explainer from the explainer subagent, asking for several to-dos per call (batches).",
  "Output only the plan JSON object, no prose and no code fences.",
  "Never include URLs.",
].join(" ");

const AGENTS = {
  explainer: {
    description: "Writes a 1-2 sentence explainer for each to-do it is given.",
    prompt: "Given a list of to-dos, reply with a 1-2 sentence plain explainer for each. No URLs.",
    model: "haiku",
    tools: [],
  },
};

function fromEnvelope(stdout: string): PlanResult {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    return { ok: false, error: "claude output was not JSON" };
  }
  if (typeof env !== "object" || env === null) return { ok: false, error: "claude output was not an object" };
  const e = env as Obj;
  if (e.is_error === true || (typeof e.subtype === "string" && e.subtype !== "success")) {
    return { ok: false, error: `claude reported an error: ${typeof e.result === "string" ? e.result : String(e.subtype)}` };
  }
  if (e.structured_output !== undefined && e.structured_output !== null) return validatePlan(e.structured_output);
  if (typeof e.result !== "string") return { ok: false, error: "claude output had no result" };
  let t = e.result.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence) t = fence[1];
  try {
    return validatePlan(JSON.parse(t));
  } catch {
    return { ok: false, error: "claude result was not valid JSON" };
  }
}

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
  ];
}

/** Allowlist env: PATH, LANG, TMPDIR (+ FAKE_CLAUDE_* for non-default bins), app-owned HOME and CLAUDE_CONFIG_DIR. */
export function childEnv(bin: string): NodeJS.ProcessEnv {
  const keep = bin === "claude" ? /^(PATH|LANG|TMPDIR)$/ : /^(PATH|LANG|TMPDIR|FAKE_CLAUDE_.*)$/;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.test(k))) as NodeJS.ProcessEnv;
  const cfg = claudeConfigDir();
  const home = join(cfg, "home");
  env.CLAUDE_CONFIG_DIR = cfg;
  env.HOME = home;
  return env;
}

function ensureHome(): void {
  mkdirSync(join(claudeConfigDir(), "home"), { recursive: true, mode: 0o700 });
}

export type Spawned = { ok: true; stdout: string } | { ok: false; error: string };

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

export async function runClaude(opts: { bin?: string; context: unknown; timeoutMs?: number }): Promise<PlanResult> {
  const args = [
    "-p", INSTRUCTIONS,
    "--model", "sonnet",
    "--output-format", "json",
    "--agents", JSON.stringify(AGENTS),
    "--tools", "Task",
    ...isolationArgs(),
    "--json-schema", JSON.stringify(PLAN_JSON_SCHEMA),
  ];
  const r = await spawnClaude(claudeBin(opts.bin), args, JSON.stringify(opts.context), opts.timeoutMs ?? 240000);
  return r.ok ? fromEnvelope(r.stdout) : { ok: false, error: r.error };
}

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
export function envelopeValue(stdout: string): { ok: true; value: unknown } | { ok: false; error: string } {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    return { ok: false, error: "claude output was not JSON" };
  }
  if (typeof env !== "object" || env === null) return { ok: false, error: "claude output was not an object" };
  const e = env as Obj;
  if (e.is_error === true || (typeof e.subtype === "string" && e.subtype !== "success")) {
    return { ok: false, error: `claude reported an error: ${typeof e.result === "string" ? e.result : String(e.subtype)}` };
  }
  if (e.structured_output !== undefined && e.structured_output !== null) return { ok: true, value: e.structured_output };
  if (typeof e.result !== "string") return { ok: false, error: "claude output had no result" };
  let t = e.result.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence) t = fence[1];
  try {
    return { ok: true, value: JSON.parse(t) };
  } catch {
    return { ok: false, error: "claude result was not valid JSON" };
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
