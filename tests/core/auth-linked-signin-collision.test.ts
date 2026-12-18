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
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "auth-collision-")), "t.db");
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

describe("sign-in sub collision between primary and linked", () => {
  it("AC-C1 sub that is one user's primary and another user's linked is not_allowed, no session", async () => {
    seedUser("V", "S", "me@example.com");
    process.env.ALLOWED_EMAILS = "me@example.com,other@example.com";
    seedUser("U", "g-u", "other@example.com");
    seedLinked("U", "S");
    const r = await signIn({ sub: "S", email: "me@example.com" });
    expect(loc(r)).toContain("/login?error=not_allowed");
    expect(count("auth_sessions")).toBe(0);
  });

  it("AC-C2 same user holds sub as primary and linked: signs in as that user", async () => {
    seedUser("U", "S", "me@example.com");
    seedLinked("U", "S");
    const r = await signIn({ sub: "S", email: "me@example.com" });
    expect(loc(r)).toContain("/ops/work-mode");
    expect(sessionUsers()).toEqual(["U"]);
  });
});
