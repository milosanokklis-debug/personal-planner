import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { cliAvailable } from "@/lib/agent/cli";

export type ModelChoice = "haiku" | "sonnet";
export const MODEL_IDS: Record<ModelChoice, string> = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5" };
/** USD per million tokens. Table date: 2026-11-03 (claude-api skill; haiku rates apply to prompts up to 100K tokens). */
const PRICES: Record<ModelChoice, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  sonnet: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};
const RATE_LIMIT = 30;
export const MAX_MESSAGE = 4000;

const CLI_MODEL = "claude-code-cli";
export const apiKeySet = () => !!process.env.ANTHROPIC_API_KEY?.trim();
export const backend = (): "api" | "cli" => (apiKeySet() ? "api" : "cli");
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export const assistantEnabled = () => apiKeySet() || cliAvailable();

/** ISO instant of 00:00 UTC on the first day of the current month. */
function monthStart(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

export function cliAsks(db: Db, userId: string): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM assistant_usage WHERE user_id=? AND model=? AND created_at>=?").get(userId, CLI_MODEL, monthStart()) as { n: number }
  ).n;
}

/** Thrown instead of overwriting stored prefs that are not a JSON object. Carries no prefs content. */
export class PrefsCorruptError extends Error {
  constructor() {
    super("prefs-corrupt");
    this.name = "PrefsCorruptError";
  }
}

function readPrefs(db: Db, userId: string): { exists: boolean; prefs: Record<string, unknown>; corrupt: boolean } {
  const row = db.prepare("SELECT prefs FROM user_settings WHERE user_id = ?").get(userId) as { prefs: string } | undefined;
  try {
    const p = JSON.parse(row?.prefs ?? "{}");
    if (p && typeof p === "object" && !Array.isArray(p)) return { exists: !!row, prefs: p, corrupt: false };
  } catch {
    /* fall through */
  }
  return { exists: !!row, prefs: {}, corrupt: true };
}

export function getModel(db: Db, userId: string): ModelChoice {
  const planner = readPrefs(db, userId).prefs.planner as { assistantModel?: unknown } | undefined;
  return planner?.assistantModel === "sonnet" ? "sonnet" : "haiku";
}

export function setModel(db: Db, userId: string, model: ModelChoice): void {
  writePlanner(db, userId, { assistantModel: model });
}

export function monthSpend(db: Db, userId: string): number {
  const r = db
    .prepare("SELECT COALESCE(SUM(cost_usd),0) AS s FROM assistant_usage WHERE user_id=? AND created_at>=?")
    .get(userId, monthStart()) as { s: number };
  return r.s;
}

export function history(db: Db, userId: string): { role: string; content: string }[] {
  const rows = db
    .prepare("SELECT role, content FROM assistant_messages WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 50")
    .all(userId) as { role: string; content: string }[];
  return rows.reverse();
}

export type HistoryMessage = { id: string; role: "user" | "assistant"; content: string; actions?: unknown; created_at: string };

/** Last 100 chat messages, oldest first. */
export function loadHistory(db: Db, userId: string): HistoryMessage[] {
  const rows = db
    .prepare("SELECT id, role, content, actions, created_at FROM assistant_messages WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 100")
    .all(userId) as { id: string; role: "user" | "assistant"; content: string; actions: string | null; created_at: string }[];
  return rows.reverse().map(({ actions, ...m }) => {
    let a: unknown;
    try {
      a = actions ? JSON.parse(actions) : undefined;
    } catch {
      a = undefined;
    }
    return a === undefined ? m : { ...m, actions: a };
  });
}

/**
 * Rate limit window = DB user messages (successes) + failed requests (timestamps kept in
 * prefs.planner.assistantFailures, so no schema change) + in-flight requests (module memory).
 */
const inFlight = new Map<string, { token: number; at: number }[]>();
let nextToken = 0;
const HOUR = 3600_000;

function recentFailures(db: Db, userId: string, now: number): number[] {
  const f = (readPrefs(db, userId).prefs.planner as { assistantFailures?: unknown } | undefined)?.assistantFailures;
  return Array.isArray(f) ? f.filter((t): t is number => typeof t === "number" && t > now - HOUR && t <= now) : [];
}

function writePlanner(db: Db, userId: string, patch: Record<string, unknown>): void {
  const { exists, prefs, corrupt } = readPrefs(db, userId);
  // Never overwrite prefs we could not parse: that would destroy the user's other settings.
  if (corrupt) throw new PrefsCorruptError();
  const planner = prefs.planner && typeof prefs.planner === "object" ? (prefs.planner as object) : {};
  prefs.planner = { ...planner, ...patch };
  const s = JSON.stringify(prefs);
  if (exists) db.prepare("UPDATE user_settings SET prefs=?, updated_at=? WHERE user_id=?").run(s, new Date().toISOString(), userId);
  else db.prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES(?,?,?)").run(randomUUID(), userId, s);
}

/** Synchronously reserves a slot (call before any await). Returns null when limited. */
export function reserveSlot(db: Db, userId: string): { finish: (ok: boolean) => void } | null {
  const now = Date.now();
  const flying = (inFlight.get(userId) ?? []).filter((t) => t.at > now - HOUR);
  const failures = recentFailures(db, userId, now);
  const r = db
    .prepare("SELECT COUNT(*) AS n FROM assistant_messages WHERE user_id=? AND role='user' AND created_at>?")
    .get(userId, new Date(now - HOUR).toISOString()) as { n: number };
  if (r.n + failures.length + flying.length >= RATE_LIMIT) return null;
  const mine = ++nextToken;
  inFlight.set(userId, [...flying, { token: mine, at: now }]);
  return {
    finish: (ok) => {
      const rest = (inFlight.get(userId) ?? []).filter((t) => t.token !== mine);
      if (rest.length) inFlight.set(userId, rest);
      else inFlight.delete(userId);
      // A success is counted via its persisted user message; a failure is recorded here.
      if (ok) return;
      try {
        writePlanner(db, userId, { assistantFailures: [...recentFailures(db, userId, Date.now()), now] });
      } catch (e) {
        // Recording is best effort: any error is swallowed so the original response survives.
        void e;
      }
    },
  };
}

const cost = (m: ModelChoice, u: Usage) => {
  const p = PRICES[m];
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
};

export type FailKind = "auth" | "billing" | "network" | "other";
export type CallResult = { ok: true; text: string } | { ok: false; kind: FailKind };

export async function callModel(db: Db, userId: string, model: ModelChoice, system: object[], messages: object[]): Promise<CallResult> {
  let res: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": process.env.ANTHROPIC_API_KEY?.trim() ?? "",
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: MODEL_IDS[model], max_tokens: 4096, system, messages }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      res = undefined;
      continue;
    }
    if (res.status < 500) break;
  }
  if (!res) return { ok: false, kind: "network" };
  if (!res.ok) {
    if (res.status >= 500) return { ok: false, kind: "network" };
    if (res.status === 401 || res.status === 403) return { ok: false, kind: "auth" };
    if (res.status === 402) return { ok: false, kind: "billing" };
    if (res.status === 400) {
      const t = await res.text().catch(() => "");
      return { ok: false, kind: /credit|billing/i.test(t) ? "billing" : "other" };
    }
    return { ok: false, kind: "other" };
  }
  let data: { stop_reason?: string; content?: { type: string; text?: string }[]; usage?: Record<string, number> };
  try {
    data = await res.json();
  } catch {
    return { ok: false, kind: "other" };
  }
  const u = data.usage ?? {};
  const usage: Usage = {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
  db.prepare(
    "INSERT INTO assistant_usage(id,user_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(
    randomUUID(),
    userId,
    MODEL_IDS[model],
    usage.input,
    usage.output,
    usage.cacheRead,
    usage.cacheWrite,
    cost(model, usage),
    new Date().toISOString(),
  );
  if (data.stop_reason === "max_tokens") return { ok: true, text: "" };
  const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  return { ok: true, text };
}
