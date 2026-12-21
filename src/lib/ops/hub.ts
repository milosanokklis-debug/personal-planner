import { HubError, health, personClient } from "@ops-hub/client";
import { ACCESS_HEADER } from "@/lib/auth/access";
import { json } from "@/lib/auth/origin";

/** Server-only access to the ops-hub /v1 routes with the Cloudflare Access service token. The browser never calls the hub. */
export type PersonClient = ReturnType<typeof personClient>;
export type HubFailure =
  | { ok: false; reason: "not_configured" | "unavailable" | "unauthorized" }
  | { ok: false; reason: "hub_error"; status: number; error: string; detail: string; field?: string };
export type HubResult<T> = { ok: true; value: T } | HubFailure;

const DEFAULT_TIMEOUT_MS = 5000;

type Config = { url: string; id: string; secret: string };

/** Read per call, never cached, so the owner's env change applies on restart and tests can set it. */
function config(): Config | null {
  const url = process.env.OPS_HUB_URL?.trim();
  if (url && !secureUrl(url)) return null;
  const id = process.env.OPS_HUB_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.OPS_HUB_ACCESS_CLIENT_SECRET?.trim();
  return url && id && secret ? { url, id, secret } : null;
}

/** https only, so the token never travels in clear text; http is allowed for localhost (local hub in dev). */
function secureUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

export const hubConfigured = () => config() !== null;

function timedFetch(ms: number): typeof fetch {
  // redirect "manual": a redirect (Access login, another origin) is never followed, so the token headers stay with the hub.
  return (input, init) => fetch(input, { ...init, redirect: "manual", signal: AbortSignal.timeout(ms) });
}

const namedRefusal = (e: { status: number; error: string }) => e.status === 403 && (e.error === "not_hub_repo" || e.error === "not_owner");

/**
 * Runs one or more hub calls. Never throws for network, timeout or hub errors; never returns the token.
 * `ownerFrom`: an owner action's request; its Access JWT goes to the hub as X-Owner-Access-Jwt, so the hub records the
 * owner rather than the service token (hub contract v3.29). Absent in local mode, where the actor stays the service.
 */
export async function withHub<T>(fn: (c: PersonClient, send: HubSend) => Promise<T>, opts: { timeoutMs?: number; ownerFrom?: Request } = {}): Promise<HubResult<T>> {
  const c = config();
  if (!c) return { ok: false, reason: "not_configured" };
  const ownerJwt = opts.ownerFrom?.headers.get(ACCESS_HEADER);
  const headers = { "CF-Access-Client-Id": c.id, "CF-Access-Client-Secret": c.secret, ...(ownerJwt ? { "X-Owner-Access-Jwt": ownerJwt } : {}) };
  const f = timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    return { ok: true, value: await fn(personClient({ baseUrl: c.url, headers, fetch: f }), hubSend(c.url, headers, f)) };
  } catch (e) {
    if (e instanceof HubError) {
      // Access answers a bad or missing token with a redirect, 401 or 403; the hub's own 403s below are refusals by name.
      if (!namedRefusal(e) && ((e.status >= 300 && e.status < 400) || e.status === 401 || e.status === 403)) return { ok: false, reason: "unauthorized" };
      if (e.error === "bad_response") return { ok: false, reason: "unavailable" };
      return { ok: false, reason: "hub_error", status: e.status, error: e.error, detail: e.detail.slice(0, 300), ...(e.field ? { field: e.field } : {}) };
    }
    // Network failures and timeouts; anything else is a bug and is rethrown.
    if (e instanceof TypeError || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))) {
      console.error(`ops hub: unavailable (${e.name}: ${e.message})`);
      return { ok: false, reason: "unavailable" };
    }
    throw e;
  }
}

/** A /v1 call the client has no method for; it fails with a HubError, as the client's own calls do. */
export type HubSend = <T>(method: string, path: string, body?: unknown) => Promise<T>;

function hubSend(url: string, headers: Record<string, string>, f: typeof fetch): HubSend {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await f(`${url.replace(/\/+$/, "")}/v1${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let b: { error?: string; detail?: string } | null;
    try {
      b = text ? JSON.parse(text) : null;
    } catch {
      throw new HubError(res.status, res.ok ? "bad_response" : "http_error", text.slice(0, 200) || res.statusText);
    }
    if (!res.ok) throw new HubError(res.status, b?.error ?? "http_error", b?.detail ?? res.statusText);
    if (b === null) throw new HubError(res.status, "bad_response", "expected JSON, got an empty body");
    return b as T;
  };
}

/**
 * GET /v1/changes (hub v3.43): the hub's change stamp `{seq, changed}` against `since`, or null when the hub cannot
 * say (not configured, unreachable, an error, or a hub before v3.43). Null means "read everything".
 */
export async function hubChanges(since: number | null, opts: { timeoutMs?: number } = {}): Promise<{ seq: number; changed: boolean } | null> {
  const c = config();
  if (!c) return null;
  const url = `${c.url.replace(/\/+$/, "")}/v1/changes${since === null ? "" : `?since=${since}`}`;
  try {
    const res = await timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)(url, { headers: { "CF-Access-Client-Id": c.id, "CF-Access-Client-Secret": c.secret } });
    if (!res.ok) return null;
    const b = (await res.json()) as { seq?: unknown; changed?: unknown };
    return typeof b.seq === "number" && typeof b.changed === "boolean" ? { seq: b.seq, changed: b.changed } : null;
  } catch (e) {
    console.warn(`ops hub: GET /changes failed, reading everything (${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

/** GET /health (no auth), with the same timeout. */
export async function hubReachable(opts: { timeoutMs?: number } = {}): Promise<boolean> {
  const c = config();
  return c ? health(c.url, timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)) : false;
}

/** The API reply for a failed hub call. */
export function hubFailureResponse(f: HubFailure): Response {
  if (f.reason !== "hub_error") return json({ error: `hub_${f.reason}` }, 503);
  // The hub's detail stays in the server log; the browser gets the error name only.
  console.error(`ops hub: ${f.status} ${f.error}: ${f.detail}`);
  const passThrough = [400, 404, 409, 422].includes(f.status) || namedRefusal(f);
  return json({ error: f.error }, passThrough ? f.status : 502);
}
