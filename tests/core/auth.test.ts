import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Contract chosen for the planned implementation (names are part of the spec):
//  cookies: session="session", state="google_oauth_state", verifier="google_oauth_verifier"
//  arctic is mocked only for token exchange; Google client otherwise real.
const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  jarWrites: [] as { name: string; value: string; opts?: Record<string, unknown> }[],
  validateCalls: [] as unknown[][],
  reqHeaders: new Headers() as Headers,
}));
const { jar, jarWrites, validateCalls } = h;
// Routes may read cookies via next/headers cookies()/headers() or via req.headers; both are supported here.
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

const claims = { sub: "g-1", email: "me@example.com", email_verified: true, name: "Me", picture: "http://p/x.png" };
let currentClaims: Record<string, unknown> = claims;
vi.mock("arctic", async (orig) => {
  const actual = await orig<typeof import("arctic")>();
  class Google extends actual.Google {
    async validateAuthorizationCode(...args: unknown[]) {
      validateCalls.push(args);
      return { idToken: () => "id-token", accessToken: () => "at" } as never;
    }
  }
  return { ...actual, Google, decodeIdToken: () => currentClaims };
});

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
const count = (t: string) => (db.prepare(`SELECT count(*) c FROM ${t}`).get() as { c: number }).c;

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "auth-")), "t.db");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  process.env.APP_URL = ORIGIN;
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  vi.stubEnv("PLANNER_ENABLED", "1");
  process.env.ALLOWED_EMAILS = "me@example.com";
  currentClaims = claims;
  jar.clear();
  jarWrites.length = 0;
  validateCalls.length = 0;
  h.reqHeaders = new Headers();
  for (const t of ["auth_sessions", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
});

const setCookies = (res: Response) => [
  ...res.headers.getSetCookie(),
  ...jarWrites.map((w) => `${w.name}=${w.value}; ${w.opts?.httpOnly ? "HttpOnly; " : ""}SameSite=${w.opts?.sameSite ?? ""}${w.opts?.maxAge !== undefined ? `; Max-Age=${w.opts.maxAge}` : ""}`),
];
const cookieNamed = (res: Response, name: string) => setCookies(res).find((c) => c.startsWith(`${name}=`));

const cookieValue = (res: Response, name: string) => cookieNamed(res, name)?.split(";")[0].slice(name.length + 1);

// null = omit that cookie (undefined would fall back to the default value).
async function callback(state = "st", cookieState: string | null = "st", verifier: string | null = "ver") {
  const { GET } = await import("@/app/api/auth/google/callback/route");
  const cookie = [
    cookieState !== null && `google_oauth_state=${cookieState}`,
    verifier !== null && `google_oauth_verifier=${verifier}`,
  ].filter(Boolean).join("; ");
  if (cookieState !== null) jar.set("google_oauth_state", cookieState);
  if (verifier !== null) jar.set("google_oauth_verifier", verifier);
  const headers = new Headers(cookie ? { cookie } : {});
  h.reqHeaders = headers;
  return GET(new NextRequest(`${ORIGIN}/api/auth/google/callback?code=c&state=${state}`, { headers }));
}

function seedSession(expires: string) {
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g-1','me@example.com')").run();
  db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at) VALUES('s1','u1',?,?)").run(sha256("tok"), expires);
}

describe("google sign-in", () => {
  it("AC-5.1 redirects to Google with scope, state, PKCE challenge and httpOnly cookies", async () => {
    const { GET } = await import("@/app/api/auth/google/route");
    const res = await GET(new NextRequest(`${ORIGIN}/api/auth/google`));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.host).toBe("accounts.google.com");
    expect(loc.searchParams.get("scope")).toBe("openid email profile");
    expect(loc.searchParams.get("state")).toBeTruthy();
    expect(loc.searchParams.get("code_challenge")).toBeTruthy();
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    for (const n of ["google_oauth_state", "google_oauth_verifier"]) {
      expect(cookieNamed(res, n), n).toMatch(/HttpOnly/i);
    }
    expect(cookieNamed(res, "google_oauth_state")).toContain(loc.searchParams.get("state")!);
    const verifier = cookieValue(res, "google_oauth_verifier")!;
    expect(verifier).toBeTruthy();
    expect(loc.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("AC-5.2 state mismatch -> 400 and no session row", async () => {
    const res = await callback("evil", "st");
    expect(res.status).toBe(400);
    expect(count("auth_sessions")).toBe(0);
    expect(cookieNamed(res, "session")).toBeUndefined();
    expect(validateCalls).toEqual([]);
  });

  it("AC-5.2 missing verifier cookie -> 400 and no session row", async () => {
    const res = await callback("st", "st", null);
    expect(res.status).toBe(400);
    expect(count("auth_sessions")).toBe(0);
    expect(cookieNamed(res, "session")).toBeUndefined();
    expect(validateCalls).toEqual([]);
  });

  it("AC-5.2 passes code and verifier cookie to token exchange", async () => {
    await callback("st", "st", "my-verifier");
    expect(validateCalls).toHaveLength(1);
    expect(validateCalls[0]).toEqual(["c", "my-verifier"]);
  });

  it("AC-5.2 missing state cookie -> 400 and no session row", async () => {
    const res = await callback("st", null);
    expect(res.status).toBe(400);
    expect(count("auth_sessions")).toBe(0);
    expect(cookieNamed(res, "session")).toBeUndefined();
    expect(validateCalls).toEqual([]);
  });

  it("AC-1.1 allowed email creates user, settings, hashed session, redirects to /ops/work-mode", async () => {
    const res = await callback();
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!, ORIGIN).pathname).toBe("/ops/work-mode");
    const u = db.prepare("SELECT * FROM users WHERE google_sub='g-1'").get() as { id: string; email: string };
    expect(u.email).toBe("me@example.com");
    expect(count("users")).toBe(1);
    expect(db.prepare("SELECT 1 FROM user_settings WHERE user_id=?").get(u.id)).toBeTruthy();
    const s = db.prepare("SELECT * FROM auth_sessions").get() as { token_hash: string };
    const c = cookieNamed(res, "session")!;
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    const token = cookieValue(res, "session")!;
    expect(token).not.toBe(s.token_hash);
    expect(s.token_hash).toBe(sha256(token));
    expect(cookieNamed(res, "trusted_device"), "no trusted_device cookie").toBeUndefined();
    jar.set("session", token);
    h.reqHeaders = new Headers({ cookie: `session=${token}` });
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toMatchObject({ id: u.id, email: "me@example.com" });
  });

  it("AC-5.3 second sign-in updates the same user by google_sub", async () => {
    await callback();
    currentClaims = { ...claims, name: "New Name" };
    await callback();
    expect(count("users")).toBe(1);
    expect((db.prepare("SELECT name FROM users").get() as { name: string }).name).toBe("New Name");
    expect(count("user_settings")).toBe(1);
  });

  it.each([
    ["email not in ALLOWED_EMAILS", () => { process.env.ALLOWED_EMAILS = "other@example.com"; }],
    ["ALLOWED_EMAILS unset", () => { delete process.env.ALLOWED_EMAILS; }],
    ["ALLOWED_EMAILS empty", () => { process.env.ALLOWED_EMAILS = ""; }],
    ["email_verified false", () => { currentClaims = { ...claims, email_verified: false }; }],
  ])("AC-5.4 rejected: %s -> /login?error, no rows", async (_n, arrange) => {
    arrange();
    const res = await callback();
    const loc = new URL(res.headers.get("location")!, ORIGIN);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("error")).toBeTruthy();
    expect(count("users")).toBe(0);
    expect(count("auth_sessions")).toBe(0);
    expect(cookieNamed(res, "session")).toBeUndefined();
  });
});

describe("sessions", () => {
  it("AC-1.2 getCurrentUser returns user for valid cookie with mfa_verified_at NULL", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    jar.set("session", "tok");
    h.reqHeaders = new Headers({ cookie: "session=tok" });
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toMatchObject({ id: "u1", email: "me@example.com" });
  });

  it("AC-1.2 requireUser and requireApiUser return the user without a 2FA gate", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    jar.set("session", "tok");
    h.reqHeaders = new Headers({ cookie: "session=tok" });
    const m = await import("@/lib/auth/session");
    expect(await m.requireUser()).toMatchObject({ id: "u1" });
    const r = await m.requireApiUser();
    expect(r).toMatchObject({ id: "u1" });
  });

  it("AC-5.5 sliding expiry extends toward 30 days on use", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    jar.set("session", "tok");
    h.reqHeaders = new Headers({ cookie: "session=tok" });
    const { getCurrentUser } = await import("@/lib/auth/session");
    await getCurrentUser();
    const { expires_at } = db.prepare("SELECT expires_at FROM auth_sessions").get() as { expires_at: string };
    expect(Date.parse(expires_at) - Date.now()).toBeGreaterThan(29 * DAY);
  });

  it("AC-5.5 expired token -> null", async () => {
    seedSession(new Date(Date.now() - 1000).toISOString());
    jar.set("session", "tok");
    h.reqHeaders = new Headers({ cookie: "session=tok" });
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toBeNull();
  });

  it("AC-5.5 unknown token -> null", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    jar.set("session", "nope");
    h.reqHeaders = new Headers({ cookie: "session=nope" });
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect(await getCurrentUser()).toBeNull();
  });

  it("AC-5.5 createSession stores only sha256 of a high-entropy token", async () => {
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g-1','me@example.com')").run();
    const { createSession } = await import("@/lib/auth/session");
    const { token } = await createSession("u1", { userAgent: "UA" });
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(token).not.toBe(sha256(token));
    const s = db.prepare("SELECT token_hash, user_agent FROM auth_sessions").get() as { token_hash: string; user_agent: string };
    expect(s.token_hash).toBe(sha256(token));
    expect(s.user_agent).toBe("UA");
  });
});

describe("signout", () => {
  const post = async (headers: Record<string, string>) => {
    const { POST } = await import("@/app/api/auth/signout/route");
    h.reqHeaders = new Headers({ cookie: "session=tok", ...headers });
    return POST(new NextRequest(`${ORIGIN}/api/auth/signout`, { method: "POST", headers: h.reqHeaders }));
  };

  it("AC-5.6 deletes session row and clears cookie", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at) VALUES('s2','u1',?,?)").run(sha256("other"), new Date(Date.now() + DAY).toISOString());
    jar.set("session", "tok");
    const res = await post({ origin: ORIGIN });
    expect(res.status).toBeLessThan(400);
    expect(count("auth_sessions")).toBe(1);
    expect((db.prepare("SELECT id FROM auth_sessions").get() as { id: string }).id).toBe("s2");
    const c = cookieNamed(res, "session")!;
    expect(c).toBeTruthy();
    expect(c).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970|session=;/i);
  });

  it("AC-5.6 foreign Origin -> 403 and session kept", async () => {
    seedSession(new Date(Date.now() + DAY).toISOString());
    jar.set("session", "tok");
    const res = await post({ origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(count("auth_sessions")).toBe(1);
  });
});

describe("route guard", () => {
  it("AC-5.7 proxy redirects /calendar without session cookie to /login", async () => {
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest(`${ORIGIN}/calendar`));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!, ORIGIN).pathname).toBe("/login");
  });

  it("AC-5.7 proxy lets /login through", async () => {
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest(`${ORIGIN}/login`));
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("location")).toBeNull();
  });

  it("AC-5.7 proxy lets /calendar through with a session cookie", async () => {
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest(`${ORIGIN}/calendar`, { headers: { cookie: "session=tok" } }));
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("linked Google account sign-in", () => {
  it("AC-2.2 ambiguous linked sub is rejected", async () => {
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g-1','me@example.com')").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u2','g-3','me@example.com')").run();
    const link = db.prepare(
      `INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,scopes,access_token_enc,refresh_token_enc,expires_at,status)
       VALUES(?,?,'google','g-2','second@other.com','gmail calendar','enc-access','enc-refresh','2030-01-01T00:00:00.000Z','active')`,
    );
    link.run("la1", "u1");
    link.run("la2", "u2");
    currentClaims = { ...claims, sub: "g-2", email: "second@other.com" };
    const res = await callback();
    expect(new URL(res.headers.get("location")!, ORIGIN).searchParams.get("error")).toBe("not_allowed");
    expect(count("auth_sessions")).toBe(0);
    expect(count("users")).toBe(2);
  });
});
