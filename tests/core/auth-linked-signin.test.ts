import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ jar: new Map<string, string>(), claims: {} as Record<string, unknown> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (h.jar.has(n) ? { name: n, value: h.jar.get(n)! } : undefined),
    set: (n: string, v: string) => void h.jar.set(n, v),
    delete: (n: string) => void h.jar.delete(n),
  }),
  headers: async () => new Headers(),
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

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const ORIGIN = "http://localhost:3000";
const count = (t: string) => (db.prepare(`SELECT count(*) c FROM ${t}`).get() as { c: number }).c;
const rows = (sql: string) => db.prepare(sql).all();

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "auth-linked-")), "t.db");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  process.env.APP_URL = ORIGIN;
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  process.env.ALLOWED_EMAILS = "me@example.com";
  h.jar.clear();
  for (const t of ["auth_sessions", "linked_accounts", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
});

async function signIn(claims: Record<string, unknown>) {
  h.claims = { email_verified: true, name: "N", picture: "http://p/n.png", ...claims };
  h.jar.set("google_oauth_state", "st");
  h.jar.set("google_oauth_verifier", "ver");
  const { GET } = await import("@/app/api/auth/google/callback/route");
  return GET(new NextRequest(`${ORIGIN}/api/auth/google/callback?code=c&state=st`));
}
const loc = (r: Response) => r.headers.get("location") ?? "";
const sessionUsers = () => (rows("SELECT user_id FROM auth_sessions") as { user_id: string }[]).map((r) => r.user_id);

function seedUser(id: string, sub: string, email: string) {
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run(id, sub, email, "Orig", "http://p/orig.png");
}
function seedLinked(userId: string, sub: string, email = "second@other.com") {
  db.prepare(
    `INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,scopes,access_token_enc,refresh_token_enc,expires_at,status)
     VALUES('la1',?,'google',?,?,'gmail calendar','enc-access','enc-refresh','2030-01-01T00:00:00.000Z','active')`,
  ).run(userId, sub, email);
}

describe("linked Google account sign-in", () => {
  it("AC-2.1 allowlisted primary signs in as its user id, and again reuses it", async () => {
    const r1 = await signIn({ sub: "g-1", email: "me@example.com" });
    expect(loc(r1)).toContain("/ops/work-mode");
    const id = (db.prepare("SELECT id FROM users WHERE google_sub='g-1'").get() as { id: string }).id;
    expect(sessionUsers()).toEqual([id]);
    await signIn({ sub: "g-1", email: "me@example.com" });
    expect(count("users")).toBe(1);
    expect(sessionUsers()).toEqual([id, id]);
  });

  it("AC-2.2 linked non-allowlisted account signs in as the owner, no new users row", async () => {
    seedUser("u1", "g-1", "me@example.com");
    seedLinked("u1", "g-2");
    const r = await signIn({ sub: "g-2", email: "second@other.com" });
    expect(loc(r)).toContain("/ops/work-mode");
    expect(sessionUsers()).toEqual(["u1"]);
    expect(count("users")).toBe(1);
  });

  it("AC-2.3 unknown unlinked unallowed account -> not_allowed, no user or session", async () => {
    const r = await signIn({ sub: "g-9", email: "stranger@other.com" });
    expect(loc(r)).toContain("/login?error=not_allowed");
    expect(count("users")).toBe(0);
    expect(count("auth_sessions")).toBe(0);
  });

  it("AC-2.4 linked secondary is rejected when the owner's email left ALLOWED_EMAILS", async () => {
    seedUser("u1", "g-1", "me@example.com");
    seedLinked("u1", "g-2");
    process.env.ALLOWED_EMAILS = "someone-else@example.com";
    const r = await signIn({ sub: "g-2", email: "second@other.com" });
    expect(loc(r)).toContain("/login?error=not_allowed");
    expect(count("auth_sessions")).toBe(0);
    expect(count("users")).toBe(1);
  });

  it("AC-2.4 linked secondary is rejected when only the secondary email is allowlisted and the owner's primary email is not", async () => {
    seedUser("u1", "g-1", "me@example.com");
    seedLinked("u1", "g-2", "second@other.com");
    process.env.ALLOWED_EMAILS = "second@other.com";
    const r = await signIn({ sub: "g-2", email: "second@other.com" });
    expect(loc(r)).toContain("/login?error=not_allowed");
    expect(count("auth_sessions")).toBe(0);
  });

  it("AC-2.5 linked sign-in leaves tokens, status and the owner's users row unchanged", async () => {
    seedUser("u1", "g-1", "me@example.com");
    seedLinked("u1", "g-2");
    const la = () => rows("SELECT * FROM linked_accounts");
    const us = () => rows("SELECT * FROM users");
    const beforeLa = la();
    const beforeUs = us();
    const r = await signIn({ sub: "g-2", email: "second@other.com", name: "Changed", picture: "http://p/changed.png" });
    expect(sessionUsers()).toEqual(["u1"]);
    expect(loc(r)).toContain("/ops/work-mode");
    expect(la()).toEqual(beforeLa);
    expect(us()).toEqual(beforeUs);
    expect(count("users")).toBe(1);
  });

  it("AC-2.6 unlinked different sub with an existing user's allowlisted email is not merged by email", async () => {
    seedUser("u1", "g-1", "me@example.com");
    const r = await signIn({ sub: "g-other", email: "me@example.com" });
    expect(sessionUsers()).not.toContain("u1");
    const u1 = db.prepare("SELECT google_sub, email FROM users WHERE id='u1'").get();
    expect(u1).toEqual({ google_sub: "g-1", email: "me@example.com" });
    expect(loc(r)).toBe(`${ORIGIN}/ops/work-mode`);
    expect(count("users")).toBe(2);
    const created = db.prepare("SELECT id FROM users WHERE google_sub='g-other'").get() as { id: string };
    expect(sessionUsers()).toEqual([created.id]);
  });
});
