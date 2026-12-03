import { HubError, health, personClient } from "@ops-hub/client";
import { ACCESS_HEADER } from "@/lib/auth/access";
import { json } from "@/lib/auth/origin";

/** Server-only access to the ops-hub /v1 routes with the Cloudflare Access service token. The browser never calls the hub. */
export type PersonClient = ReturnType<typeof personClient>;
export type HubFailure =
  | { ok: false; reason: "not_configured" | "unavailable" | "unauthorized" }
  | { ok: false; reason: "hub_error"; status: number; error: string; detail: string };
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

/**
 * Runs one or more hub calls. Never throws for network, timeout or hub errors; never returns the token.
 * `ownerFrom`: an owner action's request; its Access JWT goes to the hub as X-Owner-Access-Jwt, so the hub records the
 * owner rather than the service token (hub contract v3.29). Absent in local mode, where the actor stays the service.
 */
export async function withHub<T>(fn: (c: PersonClient) => Promise<T>, opts: { timeoutMs?: number; ownerFrom?: Request } = {}): Promise<HubResult<T>> {
  const c = config();
  if (!c) return { ok: false, reason: "not_configured" };
  const ownerJwt = opts.ownerFrom?.headers.get(ACCESS_HEADER);
  const client = personClient({
    baseUrl: c.url,
    headers: { "CF-Access-Client-Id": c.id, "CF-Access-Client-Secret": c.secret, ...(ownerJwt ? { "X-Owner-Access-Jwt": ownerJwt } : {}) },
    fetch: timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  try {
    return { ok: true, value: await fn(client) };
  } catch (e) {
    if (e instanceof HubError) {
      // Access answers a bad or missing token with a redirect, 401 or 403.
      if ((e.status >= 300 && e.status < 400) || e.status === 401 || e.status === 403) return { ok: false, reason: "unauthorized" };
      if (e.error === "bad_response") return { ok: false, reason: "unavailable" };
      return { ok: false, reason: "hub_error", status: e.status, error: e.error, detail: e.detail.slice(0, 300) };
    }
    // Network failures and timeouts; anything else is a bug and is rethrown.
    if (e instanceof TypeError || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))) {
      console.error(`ops hub: unavailable (${e.name}: ${e.message})`);
      return { ok: false, reason: "unavailable" };
    }
    throw e;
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
  const passThrough = [400, 404, 409, 422].includes(f.status);
  return json({ error: f.error }, passThrough ? f.status : 502);
}
