import { generateKeyPairSync, sign as rsaSign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The live loop (2026-11-28): the Access email existed only as an active linked Google account of another users row.
const hdr = vi.hoisted(() => ({ value: {} as Record<string, string>, cookie: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && hdr.cookie ? { name: n, value: hdr.cookie } : undefined) }),
  headers: async () => new Headers(hdr.value),
}));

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
const page = (path: string, h: Record<string, string> = {}) => new NextRequest(`https://${HOST}${path}`, { headers: { host: HOST, ...h } });
const asAccess = (email: string) => void (hdr.value = { host: HOST, "cf-access-jwt-assertion": jwt(email) });

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
let n = 0;
function seedUser(id: string, email: string) {
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, email);
}
function seedLinked(userId: string, email: string, status = "active") {
  n++;
  db.prepare(
    `INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,scopes,status) VALUES(?,?,'google',?,?,'openid',?)`,
  ).run(`la-${n}`, userId, `g-${n}`, email, status);
}

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "access-identity-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(async () => {
  for (const t of ["auth_sessions", "linked_accounts", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  vi.stubEnv("PLANNER_ENABLED", "1");
  vi.stubEnv("APP_URL", `https://${HOST}`);
  vi.stubEnv("ALLOWED_EMAILS", "student@school.edu,owner@gmail.com");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", TEAM);
  vi.stubEnv("ACCESS_AUD", AUD);
  hdr.value = { host: HOST };
  hdr.cookie = "";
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

const current = async () => (await import("@/lib/auth/session")).getCurrentUser();

describe("Access email resolves through an active linked Google account", () => {
  it("AC-1.1 an allowed Access email with no users row but an active linked google row signs in as that row's owner", async () => {
    seedUser("u-owner", "owner@gmail.com");
    seedLinked("u-owner", "Student@School.edu");
    asAccess("student@school.edu");
    expect(await current()).toMatchObject({ id: "u-owner", email: "owner@gmail.com" });
    expect((await (await import("@/proxy")).proxy(page("/calendar", hdr.value))).status).toBe(200);
  });

  it("AC-1.2 the same linked row with the Access email not in ALLOWED_EMAILS is refused by the proxy and getCurrentUser", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "owner@gmail.com");
    seedUser("u-owner", "owner@gmail.com");
    seedLinked("u-owner", "student@school.edu");
    asAccess("student@school.edu");
    expect(await current()).toBeNull();
    expect((await (await import("@/proxy")).proxy(page("/calendar", hdr.value))).status).toBe(403);
  });

  it("AC-1.3 two owners, a non-active row, or an owner whose own email is not allowed all fail closed", async () => {
    seedUser("u-a", "owner@gmail.com");
    seedUser("u-b", "other@gmail.com");
    vi.stubEnv("ALLOWED_EMAILS", "student@school.edu,owner@gmail.com,other@gmail.com");
    seedLinked("u-a", "student@school.edu");
    seedLinked("u-b", "student@school.edu");
    asAccess("student@school.edu");
    expect(await current(), "two owners").toBeNull();

    db.prepare("DELETE FROM linked_accounts").run();
    seedLinked("u-a", "student@school.edu", "error");
    expect(await current(), "non-active row").toBeNull();

    db.prepare("DELETE FROM linked_accounts").run();
    seedLinked("u-b", "student@school.edu");
    vi.stubEnv("ALLOWED_EMAILS", "student@school.edu,owner@gmail.com");
    expect(await current(), "owner not allowed").toBeNull();

    // the same user linked twice with that email is still one owner
    db.prepare("DELETE FROM linked_accounts").run();
    seedLinked("u-a", "student@school.edu");
    seedLinked("u-a", "student@school.edu");
    expect((await current())?.id).toBe("u-a");
  });

  it("AC-1.4 a users row with the Access email wins over any linked row", async () => {
    seedUser("u-owner", "owner@gmail.com");
    seedUser("u-student", "student@school.edu");
    seedLinked("u-owner", "student@school.edu");
    asAccess("student@school.edu");
    expect((await current())?.id).toBe("u-student");
  });

  it("AC-1.5 with Access off a linked account_email never resolves a user without a session cookie", async () => {
    vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
    vi.stubEnv("ACCESS_AUD", "");
    seedUser("u-owner", "owner@gmail.com");
    seedLinked("u-owner", "student@school.edu");
    asAccess("student@school.edu");
    expect(await current()).toBeNull();
  });
});
