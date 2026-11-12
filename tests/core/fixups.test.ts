import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Contract chosen for the planned implementation (names are part of the spec):
//  @/lib/auth/totp:           generateSecret(): string (base32), totpAt(secret: string|Buffer, timeSeconds): string,
//                             verifyTotp(secret, code, nowMs?): number|null (matched step, window +-1)
//  @/lib/auth/session:        getCurrentUser()/requireUser() gate on mfa_verified_at; requireUser redirects to /2fa
//                             when a session exists but is unverified; requireApiUser(): AuthUser | Response(401)
//  trusted cookie name "trusted_device" = "<token>.<base64url HMAC-SHA256(deriveKey('trusted-device'), token)>",
//                             trusted_devices.token_hash = sha256(token)
//  routes (POST unless noted; foreign Origin -> 403):
//   /api/auth/2fa/enroll          {} -> {secret, otpauthUri}; {code} -> {recoveryCodes: string[10]} and session verified
//   /api/auth/2fa/verify          {code, trustDevice?} -> 200 | 401 invalid/replayed | 429 locked
//   /api/auth/2fa/recovery        {code} -> 200 | 401
//   /api/auth/2fa/trusted-devices GET -> {devices:[{id,label,...}]}; POST {id} | {all:true} revokes (404 for foreign id)
const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  jarWrites: [] as { name: string; value: string; opts?: Record<string, unknown> }[],
  reqHeaders: new Headers() as Headers,
  throwExchange: false,
  sub: "g-1",
  email: "me@example.com",
}));
const { jar, jarWrites } = h;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string | ({ name: string; value: string } & Record<string, unknown>), v?: string, o?: Record<string, unknown>) => {
      const name = typeof n === "string" ? n : n.name;
      const value = typeof n === "string" ? (v as string) : n.value;
      let opts = o;
      if (typeof n !== "string") {
        const { name: _n, value: _v, ...rest } = n;
        opts = rest;
      }
      jar.set(name, value);
      jarWrites.push({ name, value, opts });
    },
    delete: (n: string | { name: string }) => {
      const name = typeof n === "string" ? n : n.name;
      jar.delete(name);
      jarWrites.push({ name, value: "", opts: { maxAge: 0 } });
    },
  }),
  headers: async () => h.reqHeaders,
}));
vi.mock("arctic", async (orig) => {
  const actual = await orig<typeof import("arctic")>();
  class Google extends actual.Google {
    async validateAuthorizationCode() {
      if (h.throwExchange) throw new Error("exchange failed");
      return { idToken: () => "id-token", accessToken: () => "at" } as never;
    }
  }
  return { ...actual, Google, decodeIdToken: () => ({ sub: h.sub, email: h.email, email_verified: true, name: "Me" }) };
});

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
const TRUSTED = "trusted_device";
const countOf = (t: string) => (db.prepare(`SELECT count(*) c FROM ${t}`).get() as { c: number }).c;

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "2fa-")), "t.db");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  process.env.APP_URL = ORIGIN;
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  process.env.APP_URL = ORIGIN;
  process.env.ALLOWED_EMAILS = "me@example.com";
  h.throwExchange = false;
  h.sub = "g-1";
  h.email = "me@example.com";
  vi.useRealTimers();
  jar.clear();
  jarWrites.length = 0;
  h.reqHeaders = new Headers();
  for (const t of ["trusted_devices", "recovery_codes", "totp_credentials", "auth_sessions", "user_settings", "users"]) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

function seedUser(id = "u1", sub = "g-1", email = "me@example.com") {
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, sub, email);
}
/** Signed-in-with-Google session whose 2FA is not yet verified. */
function seedSession(token = "tok", userId = "u1", id = "s-" + token) {
  db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)").run(
    id, userId, sha256(token), new Date(Date.now() + DAY).toISOString());
  jar.set("session", token);
}
const mfaAt = (id = "s-tok") =>
  (db.prepare("SELECT mfa_verified_at m FROM auth_sessions WHERE id=?").get(id) as { m: string | null }).m;
const unverify = () => db.prepare("UPDATE auth_sessions SET mfa_verified_at=NULL").run();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

async function post(route: string, body: unknown, origin: string | null = ORIGIN, extra: Record<string, string> = {}) {
  const loaders = {
    enroll: () => import("@/app/api/auth/2fa/enroll/route"),
    verify: () => import("@/app/api/auth/2fa/verify/route"),
    recovery: () => import("@/app/api/auth/2fa/recovery/route"),
    "trusted-devices": () => import("@/app/api/auth/2fa/trusted-devices/route"),
  } as const;
  const mod = await loaders[route as keyof typeof loaders]();
  const headers = new Headers({ "content-type": "application/json", cookie: cookieHeader(), ...(origin ? { origin } : {}), ...extra });
  h.reqHeaders = headers;
  return mod.POST(new NextRequest(`${ORIGIN}/api/auth/2fa/${route}`, { method: "POST", headers, body: JSON.stringify(body) })) as Promise<Response>;
}
async function getDevices() {
  const mod = await import("@/app/api/auth/2fa/trusted-devices/route");
  const headers = new Headers({ cookie: cookieHeader() });
  h.reqHeaders = headers;
  return mod.GET(new NextRequest(`${ORIGIN}/api/auth/2fa/trusted-devices`, { headers })) as Promise<Response>;
}
const nowCode = async (secret: string, offsetSteps = 0) => {
  const { totpAt } = await import("@/lib/auth/totp");
  return totpAt(secret, Date.now() / 1000 + offsetSteps * 30);
};
/** A 6-digit code that is not valid in the current +-1 window. */
async function wrongCode(secret: string) {
  const valid = await Promise.all([-1, 0, 1].map((o) => nowCode(secret, o)));
  for (let i = 0; i < 1000; i++) {
    const c = String((i * 7919) % 1_000_000).padStart(6, "0");
    if (!valid.includes(c)) return c;
  }
  throw new Error("unreachable");
}
/** Enrol + confirm; leaves the session verified. */
async function enroll(origin: string = ORIGIN) {
  const r1 = await post("enroll", {}, origin);
  const { secret } = (await r1.json()) as { secret: string };
  const r2 = await post("enroll", { code: await nowCode(secret) }, origin);
  const { recoveryCodes } = (await r2.json()) as { recoveryCodes: string[] };
  return { secret, recoveryCodes, r1, r2 };
}
const cookieOpts = (name: string) => jarWrites.filter((w) => w.name === name).at(-1)?.opts;

async function callback(extra = "code=c&state=st") {
  const { GET } = await import("@/app/api/auth/google/callback/route");
  jar.set("google_oauth_state", "st");
  jar.set("google_oauth_verifier", "ver");
  const cookie = cookieHeader();
  h.reqHeaders = new Headers({ cookie });
  return GET(new NextRequest(`${ORIGIN}/api/auth/google/callback?${extra}`, { headers: { cookie } }));
}


async function regen(body?: unknown) {
  const mod = await import("@/app/api/auth/2fa/recovery-codes/route");
  const headers = new Headers({ "content-type": "application/json", cookie: cookieHeader(), origin: ORIGIN });
  h.reqHeaders = headers;
  return mod.POST(new NextRequest(`${ORIGIN}/api/auth/2fa/recovery-codes`, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) })) as Promise<Response>;
}
const codeHashes = () => db.prepare("SELECT code_hash h FROM recovery_codes ORDER BY code_hash").all();

describe("FIX-1", () => {
  async function ready() {
    seedUser();
    seedSession();
    const e = await enroll();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    return e;
  }

  it("FIX-1 regenerate requires TOTP: no body or wrong code -> 401, codes unchanged", async () => {
    const { secret } = await ready();
    const before = codeHashes();
    expect((await regen()).status).toBe(400);
    expect((await regen({})).status).toBe(400);
    expect((await regen({ code: await wrongCode(secret) })).status).toBe(401);
    expect(codeHashes()).toEqual(before);
  });

  it("FIX-1 regenerate requires TOTP: fresh valid code -> 200 with new recoveryCodes", async () => {
    const { secret, recoveryCodes } = await ready();
    const res = await regen({ code: await nowCode(secret) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { recoveryCodes: string[] };
    expect(body.recoveryCodes).toHaveLength(10);
    expect(body.recoveryCodes.some((c) => recoveryCodes.includes(c))).toBe(false);
    expect(codeHashes().map((r) => (r as { h: string }).h).sort()).toEqual(body.recoveryCodes.map(sha256).sort());
  });

  it("FIX-1 regenerate requires TOTP: replaying the same code -> 401", async () => {
    const { secret } = await ready();
    const code = await nowCode(secret);
    expect((await regen({ code })).status).toBe(200);
    const after = codeHashes();
    expect((await regen({ code })).status).toBe(401);
    expect(codeHashes()).toEqual(after);
  });

  it("FIX-1 regenerate requires TOTP: repeated wrong codes lock out (429), even with a valid code", async () => {
    const { secret } = await ready();
    const bad = await wrongCode(secret);
    for (let i = 0; i < 5; i++) expect((await regen({ code: bad })).status).toBe(401);
    expect((await regen({ code: bad })).status).toBe(429);
    expect((await regen({ code: await nowCode(secret) })).status).toBe(429);
  });
});

describe("FIX-2", () => {
  it("FIX-2 enroll lockout re-read: credential locked while body is read -> 429 even with a valid code", async () => {
    seedUser();
    seedSession();
    const { secret } = (await (await post("enroll", {})).json()) as { secret: string };
    const code = await nowCode(secret);
    const mod = await import("@/app/api/auth/2fa/enroll/route");
    const headers = new Headers({ "content-type": "application/json", cookie: cookieHeader(), origin: ORIGIN });
    h.reqHeaders = headers;
    const req = new NextRequest(`${ORIGIN}/api/auth/2fa/enroll`, { method: "POST", headers, body: JSON.stringify({ code }) });
    Object.defineProperty(req, "json", {
      value: async () => {
        await Promise.resolve();
        db.prepare("UPDATE totp_credentials SET failed_attempts=5, locked_until=?").run(new Date(Date.now() + 15 * 60_000).toISOString());
        return { code };
      },
    });
    const res = (await mod.POST(req)) as Response;
    expect(res.status).toBe(429);
    expect(await res.json().catch(() => ({}))).not.toHaveProperty("recoveryCodes");
    expect((db.prepare("SELECT confirmed_at c FROM totp_credentials").get() as { c: string | null }).c).toBeNull();
    expect(countOf("recovery_codes")).toBe(0);
    expect(mfaAt()).toBeNull();
  });
});

describe("FIX-3", () => {
  const TOKEN = "A".repeat(20) + "b_-" + "9".repeat(20);
  async function run() {
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest(`${ORIGIN}/calendar`, { headers: { cookie: `session=${TOKEN}` } }));
    return res.headers.getSetCookie().find((c) => c.startsWith("session="))!;
  }

  it("FIX-3 proxy cookie flags: HttpOnly, SameSite=lax, Max-Age, Path, no Secure over http", async () => {
    expect(TOKEN).toHaveLength(43);
    const c = await run();
    expect(c).toContain(`session=${TOKEN}`);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=lax/i);
    expect(c).toContain("Max-Age=2592000");
    expect(c).toContain("Path=/");
    expect(c).not.toMatch(/Secure/i);
  });

  it("FIX-3 proxy cookie flags: Secure when APP_URL is https", async () => {
    process.env.APP_URL = "https://planner.example.com";
    expect(await run()).toMatch(/Secure/i);
  });

  it("FIX-3 matcher is a literal array", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(join(process.cwd(), "src/proxy.ts"), "utf8");
    expect(text).toContain("matcher: [");
    expect(text).not.toContain("flatMap");
    expect(text).not.toContain(".concat");
  });
});
