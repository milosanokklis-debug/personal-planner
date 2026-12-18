import { generateKeyPairSync, sign as rsaSign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Under Cloudflare Access the Google sign-in must land on the user the Access email resolves to, or say why it can't.
const h = vi.hoisted(() => ({ jar: new Map<string, string>(), claims: {} as Record<string, unknown>, hdr: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (h.jar.has(n) ? { name: n, value: h.jar.get(n)! } : undefined),
    set: (n: string, v: string) => void h.jar.set(n, v),
    delete: (n: string) => void h.jar.delete(n),
  }),
  headers: async () => new Headers(h.hdr),
}));
vi.mock("arctic", async (orig) => {
  const actual = await orig<typeof import("arctic")>();
  class Google extends actual.Google {
    async validateAuthorizationCode() {
      return { idToken: () => "id-token", accessToken: () => "at" } as never;
    }
  }
  return { ...actual, Google, decodeIdToken: () => h.claims };
});

const TEAM = "team.cloudflareaccess.com";
const AUD = "aud-tag-123";
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
function jwt(email: string) {
  const head = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
  const body = b64({ aud: [AUD], email, iss: `https://${TEAM}`, iat: now() - 10, nbf: now() - 10, exp: now() + 600, sub: "s", type: "app" });
  return `${head}.${body}.${rsaSign("RSA-SHA256", Buffer.from(`${head}.${body}`), key.privateKey).toString("base64url")}`;
}
const HOST = "planner.example.com";
const ORIGIN = `https://${HOST}`;

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const count = (t: string) => (db.prepare(`SELECT count(*) c FROM ${t}`).get() as { c: number }).c;
const sessionUsers = () => (db.prepare("SELECT user_id FROM auth_sessions").all() as { user_id: string }[]).map((r) => r.user_id);
const loc = (r: Response) => r.headers.get("location") ?? "";
function seedUser(id: string, sub: string, email: string) {
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, sub, email);
}
function seedLinked(userId: string, sub: string, email: string) {
  db.prepare(
    `INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,scopes,status) VALUES(?,?,'google',?,?,'openid','active')`,
  ).run(`la-${sub}`, userId, sub, email);
}

async function signIn(accessEmail: string, claims: Record<string, unknown>) {
  h.hdr = { host: HOST, "cf-access-jwt-assertion": jwt(accessEmail) };
  h.claims = { email_verified: true, name: "N", picture: "http://p/n.png", ...claims };
  h.jar.set("google_oauth_state", "st");
  h.jar.set("google_oauth_verifier", "ver");
  const { GET } = await import("@/app/api/auth/google/callback/route");
  return GET(new NextRequest(`${ORIGIN}/api/auth/google/callback?code=c&state=st`, { headers: h.hdr }));
}

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "access-callback-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(async () => {
  for (const t of ["auth_sessions", "linked_accounts", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  h.jar.clear();
  vi.stubEnv("APP_URL", ORIGIN);
  vi.stubEnv("ALLOWED_EMAILS", "student@school.edu,owner@gmail.com,other@gmail.com");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", TEAM);
  vi.stubEnv("ACCESS_AUD", AUD);
  const jwk = { ...(key.publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "k1", alg: "RS256", use: "sig" };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return url === CERTS
      ? new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response("not found", { status: 404 });
  });
  (await import("@/lib/auth/access")).resetAccessCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Google sign-in under Cloudflare Access", () => {
  it("AC-2.1 a Google login as a different user than the Access email resolves to makes no session (linked and primary)", async () => {
    seedUser("u-a", "g-a", "student@school.edu");
    seedUser("u-b", "g-b", "other@gmail.com");
    seedLinked("u-b", "g-b2", "second@gmail.com");
    const primary = await signIn("student@school.edu", { sub: "g-b", email: "other@gmail.com" });
    expect(loc(primary)).toBe(`${ORIGIN}/login?error=access_mismatch`);
    const linked = await signIn("student@school.edu", { sub: "g-b2", email: "second@gmail.com" });
    expect(loc(linked)).toBe(`${ORIGIN}/login?error=access_mismatch`);
    expect(count("auth_sessions")).toBe(0);
    // the matching account still signs in
    const ok = await signIn("student@school.edu", { sub: "g-a", email: "student@school.edu" });
    expect(loc(ok)).toBe(`${ORIGIN}/ops/work-mode`);
    expect(sessionUsers()).toEqual(["u-a"]);
  });

  it("AC-2.2 no account yet and a Google email equal to the Access email: the user is created and Access then resolves it (no loop)", async () => {
    const r = await signIn("student@school.edu", { sub: "g-new", email: "Student@School.edu" });
    expect(loc(r)).toBe(`${ORIGIN}/ops/work-mode`);
    const u = db.prepare("SELECT id, lower(email) AS email FROM users WHERE google_sub='g-new'").get() as { id: string; email: string };
    expect(u.email).toBe("student@school.edu");
    expect(sessionUsers()).toEqual([u.id]);
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect((await getCurrentUser())?.id).toBe(u.id);
  });

  it("AC-2.3 no account yet and a Google account with another email: nothing is written and /login gets access_mismatch", async () => {
    const r = await signIn("student@school.edu", { sub: "g-x", email: "owner@gmail.com" });
    expect(loc(r)).toBe(`${ORIGIN}/login?error=access_mismatch`);
    expect(count("users")).toBe(0);
    expect(count("user_settings")).toBe(0);
    expect(count("auth_sessions")).toBe(0);
  });

  it("AC-2.1 the live case: the Access email resolves through a linked row and the linked Google login signs in as that owner", async () => {
    seedUser("u-owner", "g-owner", "owner@gmail.com");
    seedLinked("u-owner", "g-student", "student@school.edu");
    const r = await signIn("student@school.edu", { sub: "g-student", email: "student@school.edu" });
    expect(loc(r)).toBe(`${ORIGIN}/ops/work-mode`);
    expect(sessionUsers()).toEqual(["u-owner"]);
  });

  it("AC-2.6 the Access user signing in with its own Google account keeps its Access email, so Access still resolves it", async () => {
    // the owner's row as fixed by hand: email is the Access email, google_sub is a Google account with another email
    seedUser("u-owner", "g-owner", "student@school.edu");
    const r = await signIn("student@school.edu", { sub: "g-owner", email: "owner@gmail.com" });
    expect(loc(r)).toBe(`${ORIGIN}/ops/work-mode`);
    expect(sessionUsers()).toEqual(["u-owner"]);
    expect((db.prepare("SELECT email FROM users WHERE id='u-owner'").get() as { email: string }).email).toBe("student@school.edu");
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect((await getCurrentUser())?.id).toBe("u-owner");
  });

  it("AC-2.6 a denied Access JWT is 403 with no session; with Access off the callback signs in as before", async () => {
    const { GET } = await import("@/app/api/auth/google/callback/route");
    h.hdr = { host: HOST };
    h.jar.set("google_oauth_state", "st");
    h.jar.set("google_oauth_verifier", "ver");
    const denied = await GET(new NextRequest(`${ORIGIN}/api/auth/google/callback?code=c&state=st`, { headers: h.hdr }));
    expect(denied.status).toBe(403);
    expect(count("auth_sessions")).toBe(0);
    vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
    vi.stubEnv("ACCESS_AUD", "");
    const off = await signIn("student@school.edu", { sub: "g-off", email: "owner@gmail.com" });
    expect(loc(off)).toBe(`${ORIGIN}/ops/work-mode`);
    expect(count("auth_sessions")).toBe(1);
  });

  it("AC-2.6 a known Google account that is not yet anyone's Access user, signing in with the Access email, takes that email", async () => {
    seedUser("u-old", "g-old", "stale@gmail.com");
    const r = await signIn("student@school.edu", { sub: "g-old", email: "student@school.edu" });
    expect(loc(r)).toBe(`${ORIGIN}/ops/work-mode`);
    expect((db.prepare("SELECT email FROM users WHERE id='u-old'").get() as { email: string }).email).toBe("student@school.edu");
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect((await getCurrentUser())?.id).toBe("u-old");
  });

  it("AC-2.6 an Access JWT for an email not in ALLOWED_EMAILS is 403; with Access off a known user's email still follows Google", async () => {
    const denied = await signIn("nobody@x.com", { sub: "g-n", email: "nobody@x.com" });
    expect(denied.status).toBe(403);
    expect(count("auth_sessions")).toBe(0);
    vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
    vi.stubEnv("ACCESS_AUD", "");
    seedUser("u-off", "g-off2", "stale@gmail.com");
    const off = await signIn("student@school.edu", { sub: "g-off2", email: "owner@gmail.com" });
    expect(loc(off)).toBe(`${ORIGIN}/ops/work-mode`);
    expect((db.prepare("SELECT email FROM users WHERE id='u-off'").get() as { email: string }).email).toBe("owner@gmail.com");
  });
});

