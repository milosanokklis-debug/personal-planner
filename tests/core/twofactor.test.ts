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
  process.env.ALLOWED_EMAILS = "me@example.com,other@example.com";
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

describe("totp", () => {
  it("AC-6.1 matches RFC 6238 SHA-1 vectors for the 20-byte ASCII secret", async () => {
    const { totpAt } = await import("@/lib/auth/totp");
    const secret = Buffer.from("12345678901234567890");
    expect(totpAt(secret, 59)).toBe("287082");
    expect(totpAt(secret, 1111111109)).toBe("081804");
    expect(totpAt(secret, 1234567890)).toBe("005924");
  });

  it("AC-6.1 generateSecret returns a random base32 secret of at least 160 bits", async () => {
    const { generateSecret } = await import("@/lib/auth/totp");
    const a = generateSecret();
    expect(a).toMatch(/^[A-Z2-7]{32,}$/);
    expect(generateSecret()).not.toBe(a);
  });
});

describe("gate", () => {
  it("AC-6.2 unverified session: getCurrentUser null and requireUser redirects to /2fa", async () => {
    seedUser();
    seedSession();
    const { getCurrentUser, requireUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toMatchObject({ digest: expect.stringContaining("/2fa") });
  });

  it("AC-6.2 verified session: getCurrentUser returns the user", async () => {
    seedUser();
    seedSession();
    db.prepare("UPDATE auth_sessions SET mfa_verified_at=? WHERE id='s-tok'").run(new Date().toISOString());
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toMatchObject({ id: "u1" });
  });

  it("AC-6.2 app APIs answer 401 for an unverified session, user object when verified", async () => {
    seedUser();
    seedSession();
    const { requireApiUser } = await import("@/lib/auth/session");
    const res = await requireApiUser();
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(401);
    db.prepare("UPDATE auth_sessions SET mfa_verified_at=?").run(new Date().toISOString());
    expect(await requireApiUser()).toMatchObject({ id: "u1" });
  });
});

describe("enroll", () => {
  it("AC-6.3 enroll returns a secret and otpauth URI, stores it unconfirmed and encrypted", async () => {
    seedUser();
    seedSession();
    const res = await post("enroll", {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { secret: string; otpauthUri: string };
    expect(body.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(body.otpauthUri).toContain("/Golem%20Planner:");
    expect(body.otpauthUri).toContain("issuer=Golem%20Planner");
    const row = db.prepare("SELECT secret_enc, confirmed_at FROM totp_credentials").get() as { secret_enc: string; confirmed_at: string | null };
    expect(row.confirmed_at).toBeNull();
    expect(row.secret_enc).not.toContain(body.secret);
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(row.secret_enc)).toBe(body.secret);
  });

  it("AC-6.3 confirming with a valid code returns 10 recovery codes once, stored hashed, and verifies the session", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes, r2 } = await enroll();
    expect(r2.status).toBe(200);
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    const rows = db.prepare("SELECT code_hash, used_at FROM recovery_codes").all() as { code_hash: string; used_at: string | null }[];
    expect(rows).toHaveLength(10);
    for (const c of recoveryCodes) {
      expect(rows.some((r) => r.code_hash === c)).toBe(false);
      expect(JSON.stringify(rows)).not.toContain(c);
    }
    expect(rows.every((r) => r.used_at === null)).toBe(true);
    expect((db.prepare("SELECT confirmed_at c FROM totp_credentials").get() as { c: string | null }).c).toBeTruthy();
    expect(mfaAt()).toBeTruthy();
  });

  it("AC-6.3 confirming with a wrong code leaves the session unverified and returns no recovery codes", async () => {
    seedUser();
    seedSession();
    const { secret } = (await (await post("enroll", {})).json()) as { secret: string };
    const res = await post("enroll", { code: await wrongCode(secret) });
    expect(res.status).toBe(401);
    expect(mfaAt()).toBeNull();
    expect(countOf("recovery_codes")).toBe(0);
  });

  it("AC-6.3 a user with a confirmed credential cannot re-enroll from a Google-only session", async () => {
    seedUser();
    seedSession();
    const { secret } = await enroll();
    unverify();
    const before = db.prepare("SELECT secret_enc FROM totp_credentials").get();
    const codesBefore = db.prepare("SELECT code_hash FROM recovery_codes ORDER BY code_hash").all();
    const r1 = await post("enroll", {});
    expect(r1.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await r1.json().catch(() => ({})))).not.toContain(secret);
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    const r2 = await post("enroll", { code: await nowCode(secret) });
    expect(r2.status).toBeGreaterThanOrEqual(400);
    expect(await r2.json().catch(() => ({}))).not.toHaveProperty("recoveryCodes");
    expect(db.prepare("SELECT secret_enc FROM totp_credentials").get()).toEqual(before);
    expect(db.prepare("SELECT code_hash FROM recovery_codes ORDER BY code_hash").all()).toEqual(codesBefore);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.3 recovery codes are stored as the sha256 hex digest of the code", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    const hashes = (db.prepare("SELECT code_hash h FROM recovery_codes").all() as { h: string }[]).map((r) => r.h).sort();
    expect(hashes).toEqual(recoveryCodes.map(sha256).sort());
  });

  it("AC-6.3 recovery codes are returned only once (a repeated confirm returns none)", async () => {
    seedUser();
    seedSession();
    const { secret } = await enroll();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    const again = await post("enroll", { code: await nowCode(secret) });
    expect(await again.json().catch(() => ({}))).not.toHaveProperty("recoveryCodes");
    expect(countOf("recovery_codes")).toBe(10);
  });

  it("AC-6.3 enroll without a session -> 401", async () => {
    expect((await post("enroll", {})).status).toBe(401);
  });

  it("AC-6.3 enroll with foreign Origin -> 403", async () => {
    seedUser();
    seedSession();
    expect((await post("enroll", {}, "https://evil.example")).status).toBe(403);
    expect(countOf("totp_credentials")).toBe(0);
  });
});

describe("verify", () => {
  async function enrolled() {
    seedUser();
    seedSession();
    const e = await enroll();
    unverify();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    return e;
  }

  it("AC-6.4 a valid code verifies the session", async () => {
    const { secret } = await enrolled();
    const res = await post("verify", { code: await nowCode(secret) });
    expect(res.status).toBe(200);
    expect(mfaAt()).toBeTruthy();
  });

  it("AC-6.4 accepts the adjacent time step (+-1 window)", async () => {
    const { secret } = await enrolled();
    expect((await post("verify", { code: await nowCode(secret, -1) })).status).toBe(200);
  });

  it("AC-6.4 the same code used again is rejected (replay)", async () => {
    const { secret } = await enrolled();
    const code = await nowCode(secret);
    expect((await post("verify", { code })).status).toBe(200);
    unverify();
    const again = await post("verify", { code });
    expect(again.status).toBe(401);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.4 a wrong code is rejected", async () => {
    const { secret } = await enrolled();
    const res = await post("verify", { code: await wrongCode(secret) });
    expect(res.status).toBe(401);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.4 6th wrong attempt within 15 minutes is refused, even with a correct code", async () => {
    const { secret } = await enrolled();
    const bad = await wrongCode(secret);
    for (let i = 0; i < 5; i++) expect((await post("verify", { code: bad })).status).toBe(401);
    expect((await post("verify", { code: bad })).status).toBe(429);
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(429);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.4 replay: after step 0 is accepted, the code from step -1 is refused", async () => {
    const { secret } = await enrolled();
    const old = await nowCode(secret, -1);
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(200);
    unverify();
    expect((await post("verify", { code: old })).status).toBe(401);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.4 lockout ends after the 15-minute window", async () => {
    const { secret } = await enrolled();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const bad = await wrongCode(secret);
    for (let i = 0; i < 5; i++) await post("verify", { code: bad });
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(429);
    vi.setSystemTime(new Date("2026-01-01T12:14:00Z"));
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(429);
    vi.setSystemTime(new Date("2026-01-01T12:16:00Z"));
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(200);
    expect(mfaAt()).toBeTruthy();
  });

  it("AC-6.4 the failure counter resets after a successful verification", async () => {
    const { secret } = await enrolled();
    const bad = await wrongCode(secret);
    for (let i = 0; i < 4; i++) expect((await post("verify", { code: bad })).status).toBe(401);
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(200);
    unverify();
    for (let i = 0; i < 5; i++) expect((await post("verify", { code: bad })).status).toBe(401);
  });

  it("AC-6.4 lockout applies across a fresh session of the same user", async () => {
    const { secret } = await enrolled();
    const bad = await wrongCode(secret);
    for (let i = 0; i < 5; i++) await post("verify", { code: bad });
    db.prepare("DELETE FROM auth_sessions").run();
    seedSession("tok2", "u1");
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(429);
    expect(mfaAt("s-tok2")).toBeNull();
  });

  it("AC-6.4 verify without a session -> 401", async () => {
    const { secret } = await enrolled();
    jar.delete("session");
    expect((await post("verify", { code: await nowCode(secret) })).status).toBe(401);
  });

  it("AC-6.4 verify by a user with no confirmed credential -> 401", async () => {
    seedUser();
    seedSession();
    expect((await post("verify", { code: "123456" })).status).toBe(401);
    await post("enroll", {});
    expect((await post("verify", { code: "123456" })).status).toBe(401);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.9 state-changing POST without Origin is 403 unless Sec-Fetch-Site is same-origin", async () => {
    const { secret } = await enrolled();
    const code = await nowCode(secret);
    expect((await post("verify", { code }, null)).status).toBe(403);
    expect((await post("verify", { code }, null, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post("verify", { code }, null, { "sec-fetch-site": "same-site" })).status).toBe(403);
    expect(mfaAt()).toBeNull();
    expect((await post("verify", { code }, null, { "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect(mfaAt()).toBeTruthy();
  });

  it("AC-6.9 foreign Origin -> 403 even when Sec-Fetch-Site says same-origin", async () => {
    const { secret } = await enrolled();
    const res = await post("verify", { code: await nowCode(secret) }, "https://evil.example", { "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(403);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.4 foreign Origin -> 403", async () => {
    const { secret } = await enrolled();
    expect((await post("verify", { code: await nowCode(secret) }, "https://evil.example")).status).toBe(403);
    expect(mfaAt()).toBeNull();
  });
});

describe("recovery", () => {
  it("AC-6.5 an unused recovery code verifies once, then fails", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    unverify();
    const res = await post("recovery", { code: recoveryCodes[0] });
    expect(res.status).toBe(200);
    expect(mfaAt()).toBeTruthy();
    expect((db.prepare("SELECT count(*) c FROM recovery_codes WHERE used_at IS NOT NULL").get() as { c: number }).c).toBe(1);
    unverify();
    expect((await post("recovery", { code: recoveryCodes[0] })).status).toBe(401);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.5 an unknown recovery code fails and other codes stay usable", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    unverify();
    expect((await post("recovery", { code: "not-a-real-code" })).status).toBe(401);
    expect((await post("recovery", { code: recoveryCodes[1] })).status).toBe(200);
  });
});

describe("recovery hardening", () => {
  it("AC-6.5 recovery with foreign Origin -> 403 and the code stays unused", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    unverify();
    expect((await post("recovery", { code: recoveryCodes[0] }, "https://evil.example")).status).toBe(403);
    expect(mfaAt()).toBeNull();
    expect(countOf("recovery_codes WHERE used_at IS NOT NULL")).toBe(0);
  });

  it("AC-6.5 5 wrong recovery attempts lock further attempts, even with a valid code", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    unverify();
    for (let i = 0; i < 5; i++) expect((await post("recovery", { code: "wrong-" + i })).status).toBe(401);
    expect((await post("recovery", { code: recoveryCodes[0] })).status).toBe(429);
    expect(mfaAt()).toBeNull();
  });

  it("AC-6.5 another user's recovery code does not work", async () => {
    seedUser();
    seedSession();
    const a = await enroll();
    seedUser("u2", "g-2", "other@example.com");
    seedSession("tok2", "u2");
    await enroll();
    unverify();
    expect((await post("recovery", { code: a.recoveryCodes[0] })).status).toBe(401);
    expect(mfaAt("s-tok2")).toBeNull();
    expect(countOf("recovery_codes WHERE used_at IS NOT NULL")).toBe(0);
  });

  it("AC-6.5 recovery without a session -> 401 and the code stays unused", async () => {
    seedUser();
    seedSession();
    const { recoveryCodes } = await enroll();
    unverify();
    jar.delete("session");
    expect((await post("recovery", { code: recoveryCodes[0] })).status).toBe(401);
    expect(countOf("recovery_codes WHERE used_at IS NOT NULL")).toBe(0);
  });
});

describe("trusted device", () => {
  async function trustLogin(origin: string = ORIGIN) {
    seedUser();
    seedSession();
    const { secret } = await enroll(origin);
    unverify();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    const res = await post("verify", { code: await nowCode(secret), trustDevice: true }, origin);
    expect(res.status).toBe(200);
    return { secret, value: jar.get(TRUSTED)! };
  }
  /** Simulates returning to the app in the same browser: fresh Google sign-in, trusted cookie kept. */
  async function returnVisit(cookieValue?: string) {
    db.prepare("DELETE FROM auth_sessions").run();
    jar.delete("session");
    if (cookieValue !== undefined) jar.set(TRUSTED, cookieValue);
    const res = await callback();
    const s = db.prepare("SELECT mfa_verified_at m FROM auth_sessions").get() as { m: string | null } | undefined;
    return { mfa: s?.m ?? null, path: new URL(res.headers.get("location")!, ORIGIN).pathname };
  }

  it("AC-6.6 trust-device sets a signed httpOnly SameSite=Lax 30-day cookie and stores only a hash", async () => {
    const { value } = await trustLogin();
    expect(value).toBeTruthy();
    const opts = cookieOpts(TRUSTED)!;
    expect(opts).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 30 * 86_400 });
    expect(opts.secure).toBeFalsy();
    const row = db.prepare("SELECT token_hash, expires_at, revoked_at FROM trusted_devices").get() as { token_hash: string; expires_at: string; revoked_at: string | null };
    expect(row.revoked_at).toBeNull();
    expect(Date.parse(row.expires_at) - Date.now()).toBeGreaterThan(29 * DAY);
    expect(JSON.stringify(row)).not.toContain(value);
    const { deriveKey } = await import("@/lib/crypto");
    const idx = value.lastIndexOf(".");
    const token = value.slice(0, idx);
    expect(value.slice(idx + 1)).toBe(createHmac("sha256", deriveKey("trusted-device")).update(token).digest("base64url"));
    expect(row.token_hash).toBe(sha256(token));
  });

  it("AC-6.6 trusted cookie is Secure when APP_URL is https", async () => {
    process.env.APP_URL = "https://planner.example.com";
    await trustLogin("https://planner.example.com");
    expect(cookieOpts(TRUSTED)!.secure).toBe(true);
  });

  it("AC-6.6 without trustDevice no trusted cookie or row is created", async () => {
    seedUser();
    seedSession();
    const { secret } = await enroll();
    unverify();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    await post("verify", { code: await nowCode(secret) });
    expect(jar.has(TRUSTED)).toBe(false);
    expect(countOf("trusted_devices")).toBe(0);
  });

  it("AC-6.6 next Google callback with the trusted cookie skips 2FA and redirects to /calendar", async () => {
    await trustLogin();
    const r = await returnVisit();
    expect(r.mfa).toBeTruthy();
    expect(r.path).toBe("/calendar");
  });

  it("AC-6.6 a callback without the trusted cookie still goes to /2fa", async () => {
    await trustLogin();
    jar.delete(TRUSTED);
    const r = await returnVisit();
    expect(r.mfa).toBeNull();
    expect(r.path).toBe("/2fa");
  });

  it("AC-6.6 expired trusted device does not skip 2FA", async () => {
    await trustLogin();
    db.prepare("UPDATE trusted_devices SET expires_at=?").run(new Date(Date.now() - 1000).toISOString());
    const r = await returnVisit();
    expect(r.mfa).toBeNull();
    expect(r.path).toBe("/2fa");
  });

  it("AC-6.6 tampered cookie does not skip 2FA", async () => {
    const { value } = await trustLogin();
    const r = await returnVisit(value.slice(0, -2) + (value.endsWith("AA") ? "BB" : "AA"));
    expect(r.mfa).toBeNull();
    expect(r.path).toBe("/2fa");
  });

  it("AC-6.6 trusted cookie has path /", async () => {
    await trustLogin();
    expect(cookieOpts(TRUSTED)!.path).toBe("/");
  });

  it("AC-6.6 user A's trusted cookie does not skip 2FA for user B", async () => {
    const { value } = await trustLogin();
    seedUser("u2", "g-2", "other@example.com");
    seedSession("tok2", "u2");
    await enroll();
    process.env.ALLOWED_EMAILS = "me@example.com,other@example.com";
    h.sub = "g-2";
    h.email = "other@example.com";
    const r = await returnVisit(value);
    expect(r.mfa).toBeNull();
    expect(r.path).toBe("/2fa");
  });

  it("AC-6.6 revoked device does not skip 2FA", async () => {
    await trustLogin();
    db.prepare("UPDATE trusted_devices SET revoked_at=?").run(new Date().toISOString());
    const r = await returnVisit();
    expect(r.mfa).toBeNull();
    expect(r.path).toBe("/2fa");
  });
});

describe("security settings: trusted devices", () => {
  const addDevice = (id: string, userId: string) =>
    db.prepare("INSERT INTO trusted_devices(id,user_id,token_hash,label,expires_at) VALUES(?,?,?,?,?)").run(
      id, userId, sha256(id), id, new Date(Date.now() + DAY).toISOString());
  function arrange() {
    seedUser();
    seedUser("u2", "g-2", "other@example.com");
    seedSession();
    db.prepare("UPDATE auth_sessions SET mfa_verified_at=?").run(new Date().toISOString());
    addDevice("d1", "u1");
    addDevice("d2", "u1");
    addDevice("x1", "u2");
  }
  const revoked = (id: string) =>
    (db.prepare("SELECT revoked_at r FROM trusted_devices WHERE id=?").get(id) as { r: string | null }).r;

  it("AC-6.7 lists only the signed-in user's devices", async () => {
    arrange();
    const res = await getDevices();
    expect(res.status).toBe(200);
    const { devices } = (await res.json()) as { devices: { id: string }[] };
    expect(devices.map((d) => d.id).sort()).toEqual(["d1", "d2"]);
    expect(JSON.stringify(devices)).not.toContain(sha256("d1"));
  });

  it("AC-6.7 an unverified session gets 401", async () => {
    arrange();
    unverify();
    expect((await getDevices()).status).toBe(401);
  });

  it("AC-6.7 revokes one device", async () => {
    arrange();
    expect((await post("trusted-devices", { id: "d1" })).status).toBe(200);
    expect(revoked("d1")).toBeTruthy();
    expect(revoked("d2")).toBeNull();
  });

  it("AC-6.7 revokes all of own devices, leaving other users' alone", async () => {
    arrange();
    expect((await post("trusted-devices", { all: true })).status).toBe(200);
    expect(revoked("d1")).toBeTruthy();
    expect(revoked("d2")).toBeTruthy();
    expect(revoked("x1")).toBeNull();
  });

  it("AC-6.7 revoking another user's device id -> 404 and unchanged", async () => {
    arrange();
    expect((await post("trusted-devices", { id: "x1" })).status).toBe(404);
    expect(revoked("x1")).toBeNull();
  });

  it("AC-6.7 revoking without a session -> 401", async () => {
    arrange();
    jar.delete("session");
    expect((await post("trusted-devices", { id: "d1" })).status).toBe(401);
    expect(revoked("d1")).toBeNull();
  });

  it("AC-6.7 revoking with an unverified session -> 401", async () => {
    arrange();
    unverify();
    expect((await post("trusted-devices", { all: true })).status).toBe(401);
    expect(revoked("d1")).toBeNull();
  });

  it("AC-6.7 foreign Origin -> 403 and nothing revoked", async () => {
    arrange();
    expect((await post("trusted-devices", { id: "d1" }, "https://evil.example")).status).toBe(403);
    expect(revoked("d1")).toBeNull();
  });
});

describe("google callback hardening", () => {
  it("AC-6.8 missing code -> /login?error=oauth_failed, no session", async () => {
    const res = await callback("state=st");
    const loc = new URL(res.headers.get("location")!, ORIGIN);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("error")).toBe("oauth_failed");
    expect(countOf("auth_sessions")).toBe(0);
  });

  it("AC-6.8 failed token exchange -> /login?error=oauth_failed, no session", async () => {
    h.throwExchange = true;
    const res = await callback();
    const loc = new URL(res.headers.get("location")!, ORIGIN);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("error")).toBe("oauth_failed");
    expect(countOf("auth_sessions")).toBe(0);
  });

  it("AC-6.8 session cookie is Secure when APP_URL is https, not otherwise", async () => {
    process.env.APP_URL = "https://planner.example.com";
    await callback();
    expect(cookieOpts("session")!.secure).toBe(true);
    jarWrites.length = 0;
    process.env.APP_URL = ORIGIN;
    await callback();
    expect(cookieOpts("session")!.secure).toBeFalsy();
  });
});
