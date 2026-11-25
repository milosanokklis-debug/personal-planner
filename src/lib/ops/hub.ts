import { HubError, health, personClient } from "@ops-hub/client";
import { json } from "@/lib/auth/origin";

/** Server-only access to the ops-hub /v1 routes with the Cloudflare Access service token. The browser never calls the hub. */
export type PersonClient = ReturnType<typeof personClient>;
export type HubFailure =
  | { ok: false; reason: "not_configured" | "unavailable" }
  | { ok: false; reason: "hub_error"; status: number; error: string; detail: string };
export type HubResult<T> = { ok: true; value: T } | HubFailure;

const DEFAULT_TIMEOUT_MS = 5000;

type Config = { url: string; id: string; secret: string };

/** Read per call, never cached, so the owner's env change applies on restart and tests can set it. */
function config(): Config | null {
  const url = process.env.OPS_HUB_URL?.trim();
  const id = process.env.OPS_HUB_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.OPS_HUB_ACCESS_CLIENT_SECRET?.trim();
  return url && id && secret ? { url, id, secret } : null;
}

export const hubConfigured = () => config() !== null;

function timedFetch(ms: number): typeof fetch {
  return (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ms) });
}

/** Runs one or more hub calls. Never throws for network, timeout or hub errors; never returns the token. */
export async function withHub<T>(fn: (c: PersonClient) => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<HubResult<T>> {
  const c = config();
  if (!c) return { ok: false, reason: "not_configured" };
  const client = personClient({
    baseUrl: c.url,
    headers: { "CF-Access-Client-Id": c.id, "CF-Access-Client-Secret": c.secret },
    fetch: timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  try {
    return { ok: true, value: await fn(client) };
  } catch (e) {
    if (e instanceof HubError) {
      // Access answers a bad or missing token with a redirect or HTML page, which the client reports as non-JSON.
      if (e.error === "bad_response") return { ok: false, reason: "unavailable" };
      return { ok: false, reason: "hub_error", status: e.status, error: e.error, detail: e.detail.slice(0, 300) };
    }
    return { ok: false, reason: "unavailable" };
  }
}

/** GET /health (no auth), with the same timeout. */
export async function hubReachable(opts: { timeoutMs?: number } = {}): Promise<boolean> {
  const c = config();
  return c ? health(c.url, timedFetch(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)) : false;
}

/** The API reply for a failed hub call. */
export function hubFailureResponse(f: HubFailure): Response {
  if (f.reason !== "hub_error") return json({ error: f.reason === "not_configured" ? "hub_not_configured" : "hub_unavailable" }, 503);
  const passThrough = [400, 404, 409, 422].includes(f.status);
  return json({ error: f.error, detail: f.detail }, passThrough ? f.status : 502);
}
