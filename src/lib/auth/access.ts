import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { isAllowedEmail } from "@/lib/auth/google";
import { isLoopbackHost, localUserEmail } from "@/lib/auth/local";

/**
 * Cloudflare Access sign-in (docs/web-full.md). With ACCESS_TEAM_DOMAIN and ACCESS_AUD set, every request that is not
 * local mode must carry a valid Cf-Access-Jwt-Assertion: RS256, signed by a key from https://<team>/cdn-cgi/access/certs,
 * aud containing ACCESS_AUD, iss https://<team>, inside exp/nbf, and an email in ALLOWED_EMAILS. Anything else fails closed.
 */
export const ACCESS_HEADER = "cf-access-jwt-assertion";
// Cloudflare adds these to every request through the tunnel; one present means the request is not local.
const CF_HEADERS = [ACCESS_HEADER, "cf-connecting-ip", "cf-ray"];
const LEEWAY_S = 30;
const KEYS_TTL_MS = 10 * 60_000;
const REFETCH_MIN_MS = 30_000; // an unknown kid refetches the keys, at most this often
const FETCH_TIMEOUT_MS = 5_000;

type Config = { team: string; aud: string };
type Headers = { get(name: string): string | null };

export function accessConfig(): Config | null {
  const team = process.env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "").toLowerCase();
  const aud = process.env.ACCESS_AUD?.trim();
  return team && aud && /^[a-z0-9.-]+$/.test(team) ? { team, aud } : null;
}

// keys: the last good set (kept when a refresh fails); at: last good fetch; tried: last attempt, good or not.
let cache: { team: string; keys: Map<string, KeyObject>; at: number; tried: number } | null = null;
let inflight: Promise<void> | null = null;
let warnedUnset = false;
export const resetAccessCache = () => void ((cache = null), (inflight = null), (warnedUnset = false));

const ACCESS_UNSET_WARNING =
  "Cloudflare Access is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD (docs/web-full.md). " +
  "Until then the site refuses every request that is not local (localhost, no Cloudflare headers).";

/** Request headers matter when Access is configured, and in production, where the unset case fails closed. */
export const accessApplies = (): boolean => !!accessConfig() || process.env.NODE_ENV === "production";

/** In production, tell the owner once that Access is missing. */
export function warnAccessUnset(): void {
  if (warnedUnset) return;
  warnedUnset = true;
  console.warn(ACCESS_UNSET_WARNING);
}

async function refresh(team: string): Promise<void> {
  const keys = cache?.team === team ? cache.keys : new Map<string, KeyObject>();
  const at = cache?.team === team ? cache.at : 0;
  cache = { team, keys, at, tried: Date.now() };
  const got = await fetchKeys(team);
  if (got && cache?.team === team) cache = { team, keys: got, at: Date.now(), tried: cache.tried };
}

async function keysFor(team: string, kid: string): Promise<KeyObject | null> {
  const c = cache?.team === team ? cache : null;
  const fresh = !!c && Date.now() - c.at < KEYS_TTL_MS;
  const canTry = !c || Date.now() - c.tried >= REFETCH_MIN_MS;
  // Refresh when stale, or when the kid is unknown (key rotation); one fetch at a time, failures at most every 30 s.
  if ((!fresh || !c.keys.has(kid)) && canTry) {
    inflight ??= refresh(team).finally(() => (inflight = null));
    await inflight;
  } else if (inflight) await inflight;
  return cache?.team === team ? (cache.keys.get(kid) ?? null) : null;
}

async function fetchKeys(team: string): Promise<Map<string, KeyObject> | null> {
  try {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
    if (!res.ok) return null;
    const body = (await res.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
    const keys = new Map<string, KeyObject>();
    for (const k of body.keys ?? []) {
      if (k.kty !== "RSA" || typeof k.kid !== "string") continue;
      try {
        keys.set(k.kid, createPublicKey({ key: k, format: "jwk" }));
      } catch {
        // skip a key we cannot read
      }
    }
    return keys.size ? keys : null;
  } catch {
    return null;
  }
}

const part = (s: string) => {
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/** The claims of an Access JWT that verifies (signature, aud, iss, exp, nbf), or null. */
async function verifiedClaims(token: string | null, c: Config): Promise<Record<string, unknown> | null> {
  if (!token || token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const head = part(h);
  const body = part(p);
  if (!head || !body || head.alg !== "RS256" || typeof head.kid !== "string") return null;
  const key = await keysFor(c.team, head.kid);
  if (!key || !verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) return null;
  const t = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
  if (!aud.includes(c.aud) || body.iss !== `https://${c.team}`) return null;
  if (typeof body.exp !== "number" || body.exp + LEEWAY_S < t) return null;
  if (body.nbf !== undefined && (typeof body.nbf !== "number" || body.nbf - LEEWAY_S > t)) return null;
  return body;
}

/** The verified, lower-cased email of an Access JWT, or null. */
export async function verifyAccessJwt(token: string | null, c: Config): Promise<string | null> {
  const body = await verifiedClaims(token, c);
  return body && typeof body.email === "string" && body.email.includes("@") ? body.email.trim().toLowerCase() : null;
}

/** ACCESS_SERVICE_CLIENT_IDS: the Access service tokens (client ids) that may use the machine routes. */
export const serviceClientIds = (): string[] =>
  (process.env.ACCESS_SERVICE_CLIENT_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * ACCESS_SERVICE_CLIENT_LANES (`clientid=lane[|lane],...`): the lanes a service token may name on the machine routes.
 * null when the client id is not bound (it may then name any lane; docs/web-full.md).
 */
export function serviceClientLanes(clientId: string): string[] | null {
  for (const entry of (process.env.ACCESS_SERVICE_CLIENT_LANES ?? "").split(",")) {
    const [id, lanes = ""] = entry.split("=", 2).map((s) => s.trim());
    if (id && id === clientId) return lanes.split("|").map((s) => s.trim()).filter(Boolean);
  }
  return null;
}

/**
 * The client id of an Access **service-token** JWT that is allowlisted in ACCESS_SERVICE_CLIENT_IDS, or null. Only the
 * machine routes (/api/ops/job-attachments) call this; every other route still needs an allowed email.
 * Per Cloudflare's application-token docs, a service-token JWT carries common_name = the token's Client ID, sub = ""
 * and no email (https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/,
 * "Service token authentication"); service_token_status is a get-identity field, not a JWT claim, so it is not required.
 * Fails closed without Access or the allowlist.
 */
export async function verifyServiceToken(h: Headers): Promise<string | null> {
  const c = accessConfig();
  const allowed = serviceClientIds();
  if (!c || !allowed.length) return null;
  const body = await verifiedClaims(h.get(ACCESS_HEADER), c);
  if (!body || body.email !== undefined || (body.sub !== undefined && body.sub !== "")) return null;
  if (body.type !== undefined && body.type !== "app") return null;
  return typeof body.common_name === "string" && allowed.includes(body.common_name) ? body.common_name : null;
}

/** Local mode, unless the request came through Cloudflare (cloudflared may rewrite Host to localhost). */
export function localEmailFor(h: Headers): string | null {
  if (CF_HEADERS.some((n) => h.get(n) !== null)) return null;
  return localUserEmail(h.get("host"));
}

export type AccessGate = { kind: "off" } | { kind: "local" } | { kind: "ok"; email: string } | { kind: "denied" };

/** What Access says about a request: off (not configured, or local in production), local mode, a signed-in allowed email, or denied. */
export async function accessGate(h: Headers): Promise<AccessGate> {
  const c = accessConfig();
  if (!c) {
    // Fail closed: a production site without Access must not go open to the internet (docs/web-full.md).
    if (process.env.NODE_ENV !== "production" || (isLoopbackHost(h.get("host")) && !CF_HEADERS.some((n) => h.get(n) !== null))) {
      return { kind: "off" };
    }
    warnAccessUnset();
    return { kind: "denied" };
  }
  if (process.env.LOCAL_USER_EMAIL && localEmailFor(h)) return { kind: "local" };
  const email = await verifyAccessJwt(h.get(ACCESS_HEADER), c);
  return email && isAllowedEmail(email) ? { kind: "ok", email } : { kind: "denied" };
}

/** For routes outside the proxy that do not use requireApiUser (Google sign-in): a 403 when Access refuses, else null. */
export async function accessRefusal(h: Headers): Promise<Response | null> {
  return (await accessGate(h)).kind === "denied" ? Response.json({ error: "forbidden" }, { status: 403 }) : null;
}
