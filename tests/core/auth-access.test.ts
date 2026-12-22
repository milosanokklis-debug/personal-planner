import { generateKeyPairSync, sign as rsaSign, type KeyObject } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hdr = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(hdr.value),
}));

const TEAM = "team.cloudflareaccess.com";
const AUD = "aud-tag-123";
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
let certCalls = 0;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(payload: Record<string, unknown>, opts: { kid?: string; priv?: KeyObject; alg?: string } = {}) {
  const head = b64({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const body = b64(payload);
  const sig = rsaSign("RSA-SHA256", Buffer.from(`${head}.${body}`), opts.priv ?? key.privateKey).toString("base64url");
  return `${head}.${body}.${sig}`;
}
const now = () => Math.floor(Date.now() / 1000);
const claims = (email: string, extra: Record<string, unknown> = {}) =>
  ({ aud: [AUD], email, iss: `https://${TEAM}`, iat: now() - 10, nbf: now() - 10, exp: now() + 600, sub: "s", type: "app", ...extra });

const page = (path: string, headers: Record<string, string> = {}, host = "planner.example.com") =>
  new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } });

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "access-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-owner", "sub-owner", "owner@example.com");
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-stranger", "sub-stranger", "stranger@example.com");
});
afterAll(() => db?.close());
beforeEach(async () => {
  vi.stubEnv("PLANNER_ENABLED", "1");
  vi.stubEnv("APP_URL", "https://planner.example.com");
  vi.stubEnv("ALLOWED_EMAILS", "owner@example.com");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", TEAM);
  vi.stubEnv("ACCESS_AUD", AUD);
  hdr.value = { host: "planner.example.com" };
  certCalls = 0;
  const jwk = { ...(key.publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "k1", alg: "RS256", use: "sig" };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === CERTS) {
      certCalls++;
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("not found", { status: 404 });
  });
  (await import("@/lib/auth/access")).resetAccessCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const proxyOf = async () => (await import("@/proxy")).proxy;
const current = async () => (await import("@/lib/auth/session")).getCurrentUser();
const sessionsCount = () => (db.prepare("SELECT count(*) AS n FROM auth_sessions").get() as { n: number }).n;

describe("Cloudflare Access sign-in", () => {
  it("AC-12.1 with Access unset nothing changes: a page without a cookie goes to /login, an API passes to its own check", async () => {
    vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
    vi.stubEnv("ACCESS_AUD", "");
    const proxy = await proxyOf();
    const res = await proxy(page("/calendar"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://planner.example.com/login");
    const api = await proxy(page("/api/ops/inbox"));
    expect(api.status).toBe(200);
    hdr.value = { host: "planner.example.com", "cf-access-jwt-assertion": jwt(claims("owner@example.com")) };
    expect(await current()).toBeNull(); // the header means nothing without Access configured
    expect(certCalls).toBe(0);
  });

  it("AC-12.2 with Access set, a missing, forged, wrong-audience, wrong-issuer, expired or unsigned JWT is 403 and makes no session", async () => {
    const proxy = await proxyOf();
    const bad = [
      undefined,
      jwt(claims("owner@example.com"), { priv: other.privateKey }),
      jwt(claims("owner@example.com", { aud: ["someone-else"] })),
      jwt(claims("owner@example.com", { iss: "https://evil.cloudflareaccess.com" })),
      jwt(claims("owner@example.com", { exp: now() - 120 })),
      jwt(claims("owner@example.com", { nbf: now() + 600 })),
      jwt(claims("owner@example.com"), { alg: "none" }),
      jwt(claims("owner@example.com"), { kid: "unknown" }),
      "not.a.jwt",
    ];
    for (const [i, t] of bad.entries()) {
      const h: Record<string, string> = t ? { "cf-access-jwt-assertion": t } : {};
      for (const path of ["/calendar", "/api/ops/chat", "/login", "/"]) expect((await proxy(page(path, h))).status, `case ${i} ${path}`).toBe(403);
      hdr.value = { host: "planner.example.com", ...h };
      expect(await current(), `case ${i}`).toBeNull();
    }
    expect(sessionsCount()).toBe(0);
  });

  it("AC-12.3 a valid JWT for an allowed email with a user row signs in without the Google cookie; a disallowed email is refused", async () => {
    const proxy = await proxyOf();
    const ok = { "cf-access-jwt-assertion": jwt(claims("Owner@Example.com")) };
    expect((await proxy(page("/calendar", ok))).status).toBe(200);
    expect((await proxy(page("/api/ops/chat", ok))).status).toBe(200);
    hdr.value = { host: "planner.example.com", ...ok };
    expect((await current())?.id).toBe("u-owner");
    expect(await current()).toMatchObject({ id: "u-owner", email: "owner@example.com" });
    expect(certCalls).toBe(1); // the keys are cached
    const no = { "cf-access-jwt-assertion": jwt(claims("stranger@example.com")) };
    expect((await proxy(page("/calendar", no))).status).toBe(403);
    hdr.value = { host: "planner.example.com", ...no };
    expect(await current()).toBeNull();
    expect(sessionsCount()).toBe(0);
  });

  it("AC-12.2 the hub's signed replan push is not behind the Access gate", async () => {
    const proxy = await proxyOf();
    expect((await proxy(page("/api/ops/replan"))).status).toBe(200);
  });

  it("d1a96931 only the static install files pass the gate without a JWT", async () => {
    const proxy = await proxyOf();
    const install = {
      "/manifest.webmanifest": "public/manifest.webmanifest",
      "/icons/icon-192.png": "public/icons/icon-192.png",
      "/icons/icon-512.png": "public/icons/icon-512.png",
      "/icons/maskable-512.png": "public/icons/maskable-512.png",
      "/apple-icon.png": "src/app/apple-icon.png",
    };
    for (const [path, file] of Object.entries(install)) {
      expect((await proxy(page(path))).status, path).not.toBe(403);
      expect(existsSync(file), file).toBe(true);
    }
    const gated = ["/", "/login", "/ops/voice", "/sw.js", "/api/ops/chat", "/icons/other.png", "/icons/icon-192.png/x", "/manifest.webmanifest/x"];
    for (const path of gated) expect((await proxy(page(path))).status, path).toBe(403);
  });

  it("AC-12.4 on a loopback host with LOCAL_USER_EMAIL local mode still applies; a request through the tunnel does not get it", async () => {
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    const proxy = await proxyOf();
    expect((await proxy(page("/calendar", {}, "localhost:3000"))).status).toBe(200);
    hdr.value = { host: "localhost:3000" };
    expect((await current())?.id).toBe("u-owner");
    // cloudflared rewriting Host to localhost still carries Cloudflare's headers: Access applies
    expect((await proxy(page("/calendar", { "cf-connecting-ip": "203.0.113.9" }, "localhost:3000"))).status).toBe(403);
    hdr.value = { host: "localhost:3000", "cf-connecting-ip": "203.0.113.9" };
    expect(await current()).toBeNull();
  });

  it("AC-12.2 APIs are gated in requireApiUser: a missing or forged JWT is 403, a valid one gives the user", async () => {
    const { requireApiUser } = await import("@/lib/auth/session");
    hdr.value = { host: "planner.example.com" };
    expect(((await requireApiUser()) as Response).status).toBe(403);
    hdr.value = { host: "planner.example.com", "cf-access-jwt-assertion": jwt(claims("owner@example.com"), { priv: other.privateKey }) };
    expect(((await requireApiUser()) as Response).status).toBe(403);
    hdr.value = { host: "planner.example.com", "cf-access-jwt-assertion": jwt(claims("owner@example.com")) };
    expect(await requireApiUser()).toMatchObject({ id: "u-owner" });
    // the proxy never runs for /api/* (its matcher), which is why requireApiUser checks
    const { config } = await import("@/proxy");
    const res = config.matcher.map((m: string) => new RegExp(`^${m.replace(/:path\*/g, ".*")}$`));
    expect(res.some((r: RegExp) => r.test("/api/ops/chat"))).toBe(false);
    expect(res.some((r: RegExp) => r.test("/2fa-later"))).toBe(true);
  });

  it("AC-12.2 the Google sign-in routes refuse a request without a valid Access JWT, so no session is made", async () => {
    const start = (await import("@/app/api/auth/google/route")).GET;
    const callback = (await import("@/app/api/auth/google/callback/route")).GET;
    const r = (p: string, h: Record<string, string> = {}) => new NextRequest(`https://planner.example.com${p}`, { headers: { host: "planner.example.com", ...h } });
    hdr.value = { host: "planner.example.com" };
    expect((await start(r("/api/auth/google"))).status).toBe(403);
    expect((await callback(r("/api/auth/google/callback?code=c&state=s"))).status).toBe(403);
    hdr.value = { host: "planner.example.com", "cf-access-jwt-assertion": jwt(claims("owner@example.com", { exp: now() - 120 })) };
    expect((await callback(r("/api/auth/google/callback?code=c&state=s"))).status).toBe(403);
    expect(sessionsCount()).toBe(0);
  });

  it("AC-12.2 a failed key refresh keeps the cached keys, and concurrent checks share one fetch", async () => {
    const { verifyAccessJwt, accessConfig } = await import("@/lib/auth/access");
    const c = accessConfig()!;
    const t = jwt(claims("owner@example.com"));
    const all = await Promise.all([verifyAccessJwt(t, c), verifyAccessJwt(t, c), verifyAccessJwt(t, c)]);
    expect(all).toEqual(["owner@example.com", "owner@example.com", "owner@example.com"]);
    expect(certCalls).toBe(1);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60_000); // past the cache TTL
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const late = jwt(claims("owner@example.com"));
    expect(await verifyAccessJwt(late, c)).toBe("owner@example.com");
    vi.useRealTimers();
  });
});
