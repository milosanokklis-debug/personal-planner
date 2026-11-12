import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  jarWrites: [] as { name: string; value: string; opts?: Record<string, unknown> }[],
  reqHeaders: new Headers() as Headers,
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
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url}` });
  },
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const ORIGIN = "http://localhost:3000";
const FX = join(__dirname, "fixtures/google/oauth");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const count = (t: string, where = "1=1") => (db.prepare(`SELECT count(*) c FROM ${t} WHERE ${where}`).get() as { c: number }).c;
const accounts = () => db.prepare("SELECT * FROM linked_accounts ORDER BY external_id").all() as Record<string, string | null>[];

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (sub: string, email: string) => `${b64({ alg: "none" })}.${b64({ sub, email, email_verified: true })}.sig`;
const tokenBody = (file: string, sub: string, email: string) => ({ ...JSON.parse(fx(file)), id_token: idToken(sub, email) });

type FetchCall = { url: string; init?: RequestInit };
let fetchCalls: FetchCall[] = [];
function stubFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  fetchCalls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}

let prevAllowedEmails: string | undefined;
beforeAll(async () => {
  prevAllowedEmails = process.env.ALLOWED_EMAILS;
  process.env.ALLOWED_EMAILS = "u1@example.com,u2@example.com";
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "goscopes-")), "t.db");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  process.env.APP_URL = ORIGIN;
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => {
  db?.close();
  if (prevAllowedEmails === undefined) delete process.env.ALLOWED_EMAILS;
  else process.env.ALLOWED_EMAILS = prevAllowedEmails;
});
afterEach(() => vi.unstubAllGlobals());

const T0 = "2026-01-01T00:00:00.000Z";
function seedUser(id: string, withSession = false) {
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `login-${id}`, `${id}@example.com`);
  if (withSession) {
    db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
      .run(`s-${id}`, id, sha256(`tok-${id}`), new Date(Date.now() + 86_400_000).toISOString(), T0);
    jar.set("session", `tok-${id}`);
  }
}

beforeEach(() => {
  jar.clear();
  jarWrites.length = 0;
  h.reqHeaders = new Headers();
  for (const t of ["email_items", "events", "academic_periods", "calendars", "linked_accounts", "auth_sessions", "user_settings", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
});

async function startLink() {
  const { GET } = await import("@/app/api/integrations/google/route");
  return GET(new NextRequest(`${ORIGIN}/api/integrations/google`));
}
async function callback(state = "st", cookieState: string | null = "st", verifier: string | null = "ver", code = "c") {
  const { GET } = await import("@/app/api/integrations/google/callback/route");
  if (cookieState !== null) jar.set("link_oauth_state", cookieState);
  if (verifier !== null) jar.set("link_oauth_verifier", verifier);
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  h.reqHeaders = new Headers({ cookie });
  return GET(new NextRequest(`${ORIGIN}/api/integrations/google/callback?code=${code}&state=${state}`, { headers: h.reqHeaders }));
}
const loc = (res: Response) => new URL(res.headers.get("location")!, ORIGIN);
const setCookies = (res: Response) => [
  ...res.headers.getSetCookie(),
  ...jarWrites.map((w) => `${w.name}=${w.value}; ${w.opts?.httpOnly ? "HttpOnly; " : ""}${w.opts?.maxAge !== undefined ? `Max-Age=${w.opts.maxAge}` : ""}`),
];
const cookieNamed = (res: Response, n: string) => setCookies(res).find((c) => c.startsWith(`${n}=`));

async function seedLinked(userId: string, id: string, over: { expiresAt?: string; refresh?: string | null } = {}) {
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,'google',?,?,?,?,?,'active')",
  ).run(id, userId, `sub-${id}`, `${id}@gmail.com`, encrypt("AT-old"), over.refresh === null ? null : encrypt(over.refresh ?? "RT-old"), over.expiresAt ?? new Date(Date.now() - 60_000).toISOString());
}

const A = "https://www.googleapis.com/auth/";
const withScope = (scope: string) => ({ ...tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com"), scope });

describe("callback scope check", () => {
  it("rejects a grant lacking gmail.readonly: no row, insufficient_scope", async () => {
    seedUser("u1", true);
    stubFetch(() => ({ body: withScope(`openid email ${A}calendar.readonly ${A}calendar.events`) }));
    const res = await callback();
    expect(loc(res).pathname).toBe("/accounts");
    expect(loc(res).searchParams.get("error")).toBe("insufficient_scope");
    expect(count("linked_accounts")).toBe(0);
  });

  it("links when all three scopes are granted", async () => {
    seedUser("u1", true);
    stubFetch(() => ({ body: withScope(`openid email ${A}gmail.readonly ${A}calendar.readonly ${A}calendar.events`) }));
    const res = await callback();
    expect(loc(res).searchParams.get("linked")).toBe("google");
    expect(count("linked_accounts")).toBe(1);
  });
});

describe("refresh token rotation", () => {
  it("stores a rotated refresh token encrypted and decrypts to the new value", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: { ...JSON.parse(fx("refresh-ok.json")), refresh_token: "RT-rotated" } }));
    const { getAccessToken } = await import("@/lib/integrations/google/tokens");
    expect(await getAccessToken(db, "u1", "acc1")).toEqual({ ok: true, token: "AT-refreshed" });
    const row = accounts()[0];
    expect(JSON.stringify(row)).not.toContain("RT-rotated");
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(row.refresh_token_enc!)).toBe("RT-rotated");
  });

  it("keeps the old refresh token when none is returned", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: JSON.parse(fx("refresh-ok.json")) }));
    const { getAccessToken } = await import("@/lib/integrations/google/tokens");
    await getAccessToken(db, "u1", "acc1");
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(accounts()[0].refresh_token_enc!)).toBe("RT-old");
  });
});
