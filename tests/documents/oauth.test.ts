import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
const FX = join(__dirname, "fixtures");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const count = (t: string, where = "1=1") => (db.prepare(`SELECT count(*) c FROM ${t} WHERE ${where}`).get() as { c: number }).c;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (sub: string, email: string) => `${b64({ alg: "none" })}.${b64({ sub, email, email_verified: true })}.sig`;
const tokenBody = (file: string, sub: string, email: string) => ({ ...JSON.parse(fx(file)), id_token: idToken(sub, email) });

let fetchCalls: { url: string; init?: RequestInit }[] = [];
function stubFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  fetchCalls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}

const savedEnv: Record<string, string | undefined> = {};
beforeAll(async () => {
  for (const k of ["ALLOWED_EMAILS", "GOOGLE_PICKER_API_KEY", "GOOGLE_CLOUD_PROJECT_NUMBER"]) savedEnv[k] = process.env[k];
  process.env.ALLOWED_EMAILS = "u1@example.com,u2@example.com";
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "docsoauth-")), "t.db");
  process.env.GOOGLE_CLIENT_ID = "cid";
  process.env.GOOGLE_CLIENT_SECRET = "csecret";
  process.env.GOOGLE_PICKER_API_KEY = "picker-key-xyz";
  process.env.GOOGLE_CLOUD_PROJECT_NUMBER = "1234567890";
  process.env.APP_URL = ORIGIN;
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => {
  db?.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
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
async function seedLinked(userId: string, id: string) {
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,'google',?,?,?,?,?,'active')",
  ).run(id, userId, `sub-${id}`, `${id}@gmail.com`, encrypt("MAIL-AT-SECRET"), encrypt("MAIL-RT-SECRET"), new Date(Date.now() + 3_600_000).toISOString());
}
async function seedGrant(userId: string, accId: string, expiresInMs = 3_600_000, refresh: string | null = "DRIVE-RT-OLD") {
  const { encrypt } = await import("@/lib/crypto");
  const { upsertGrant } = await import("@/lib/documents/store");
  return upsertGrant(db, userId, {
    linkedAccountId: accId,
    scopes: "openid email https://www.googleapis.com/auth/drive.file",
    accessTokenEnc: encrypt("DRIVE-AT-OLD"),
    refreshTokenEnc: refresh ? encrypt(refresh) : null,
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  });
}

beforeEach(() => {
  jar.clear();
  jarWrites.length = 0;
  h.reqHeaders = new Headers();
  for (const t of ["documents", "doc_grants", "linked_accounts", "auth_sessions", "user_settings", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
});

const loc = (res: Response) => new URL(res.headers.get("location")!, ORIGIN);
const setCookies = (res: Response) => [...res.headers.getSetCookie(), ...jarWrites.map((w) => `${w.name}=${w.value}`)];
const DRIVE = "https://www.googleapis.com/auth/drive.file";

async function start(accountId: string) {
  const { GET } = await import("@/app/api/documents/google/route");
  return GET(new NextRequest(`${ORIGIN}/api/documents/google?accountId=${accountId}`));
}
async function callback(accountId: string, state = "st", cookieState: string | null = "st") {
  const { GET } = await import("@/app/api/documents/google/callback/route");
  if (cookieState !== null) jar.set("docs_oauth_state", cookieState);
  jar.set("docs_oauth_verifier", "ver");
  jar.set("docs_oauth_account", accountId);
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  h.reqHeaders = new Headers({ cookie });
  return GET(new NextRequest(`${ORIGIN}/api/documents/google/callback?code=c&state=${state}`, { headers: h.reqHeaders }));
}
async function picker(accountId: string, origin: string | null = ORIGIN) {
  const { POST } = await import("@/app/api/documents/picker-token/route");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (origin !== null) headers.origin = origin;
  return POST(new NextRequest(`${ORIGIN}/api/documents/picker-token`, { method: "POST", headers, body: JSON.stringify({ accountId }) }));
}

describe("docs grant start", () => {
  it("AC-2.1 redirects to Google with drive.file only, no incremental scopes, offline, login_hint, PKCE, cookies", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    const res = await start("acc1");
    const u = loc(res);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe(`openid email ${DRIVE}`);
    expect(u.searchParams.get("include_granted_scopes")).toBe("false");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("login_hint")).toBe("acc1@gmail.com");
    expect(u.searchParams.get("code_challenge")).toBeTruthy();
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/documents/google/callback`);
    const state = u.searchParams.get("state")!;
    expect(state).toBeTruthy();
    expect(setCookies(res).some((c) => c.includes(state))).toBe(true);
    expect(jarWrites.length).toBeGreaterThanOrEqual(2);
    const w = (n: string) => jarWrites.find((x) => x.name === n);
    expect(w("docs_oauth_state")?.value).toBe(state);
    expect(w("docs_oauth_account")?.value).toBe("acc1");
    const verifier = w("docs_oauth_verifier")!.value;
    expect(verifier).toBeTruthy();
    expect(u.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    for (const n of ["docs_oauth_state", "docs_oauth_verifier", "docs_oauth_account"]) expect(w(n)?.opts?.httpOnly).toBe(true);
  });

  it("AC-2.1 another user's account id returns 404", async () => {
    seedUser("u1", true);
    seedUser("u2");
    await seedLinked("u2", "acc2");
    const res = await start("acc2");
    expect(res.status).toBe(404);
  });
});

describe("docs grant callback", () => {
  it("AC-2.2 matching sub and drive.file stores encrypted tokens and redirects connected=1", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: tokenBody("token-drive.json", "sub-acc1", "acc1@gmail.com") }));
    const res = await callback("acc1");
    expect(loc(res).pathname).toBe("/documents");
    expect(loc(res).searchParams.get("connected")).toBe("1");
    const row = db.prepare("SELECT * FROM doc_grants WHERE user_id='u1' AND linked_account_id='acc1'").get() as Record<string, string>;
    expect(row).toBeTruthy();
    expect(row.access_token_enc).not.toBe("DRIVE-AT");
    expect(row.access_token_enc).not.toContain("DRIVE-AT");
    expect(row.refresh_token_enc).not.toContain("DRIVE-RT");
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(row.access_token_enc)).toBe("DRIVE-AT");
    expect(decrypt(row.refresh_token_enc)).toBe("DRIVE-RT");
    expect(row.scopes).toContain(DRIVE);
    expect(Math.abs(new Date(row.expires_at).getTime() - (Date.now() + 3_600_000))).toBeLessThan(60_000);
    expect(fetchCalls.length).toBe(1);
    expect(fetchCalls[0].url).toBe("https://oauth2.googleapis.com/token");
    const sent = new URLSearchParams(String(fetchCalls[0].init?.body));
    expect(sent.get("code_verifier")).toBe("ver");
    expect(sent.get("code")).toBe("c");
    expect(sent.get("redirect_uri")).toBe(`${ORIGIN}/api/documents/google/callback`);
    const la = db.prepare("SELECT access_token_enc a, refresh_token_enc r FROM linked_accounts WHERE id='acc1'").get() as { a: string; r: string };
    expect(decrypt(la.a)).toBe("MAIL-AT-SECRET");
    expect(decrypt(la.r)).toBe("MAIL-RT-SECRET");
  });

  it("AC-2.2 sub mismatch stores nothing and redirects error=account_mismatch", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: tokenBody("token-drive.json", "someone-else", "acc1@gmail.com") }));
    const res = await callback("acc1");
    expect(loc(res).searchParams.get("error")).toBe("account_mismatch");
    expect(count("doc_grants")).toBe(0);
  });

  it("AC-2.2 missing drive.file scope redirects error=insufficient_scope", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: tokenBody("token-no-drive.json", "sub-acc1", "acc1@gmail.com") }));
    const res = await callback("acc1");
    expect(loc(res).searchParams.get("error")).toBe("insufficient_scope");
    expect(count("doc_grants")).toBe(0);
  });

  it("AC-2.2 bad state redirects error=state and stores nothing", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: tokenBody("token-drive.json", "sub-acc1", "acc1@gmail.com") }));
    const res = await callback("acc1", "other-state", "st");
    expect(loc(res).searchParams.get("error")).toBe("state");
    expect(count("doc_grants")).toBe(0);
    expect(fetchCalls.length).toBe(0);
  });

  it("AC-2.2 missing state cookie redirects error=state, no fetch, stores nothing", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: tokenBody("token-drive.json", "sub-acc1", "acc1@gmail.com") }));
    const res = await callback("acc1", "st", null);
    expect(loc(res).searchParams.get("error")).toBe("state");
    expect(count("doc_grants")).toBe(0);
    expect(fetchCalls.length).toBe(0);
  });

  it("AC-2.2 account cookie for another user's account stores nothing, error=account_mismatch", async () => {
    seedUser("u1", true);
    seedUser("u2");
    await seedLinked("u2", "acc2");
    stubFetch(() => ({ body: tokenBody("token-drive.json", "sub-acc2", "acc2@gmail.com") }));
    const res = await callback("acc2");
    expect(loc(res).searchParams.get("error")).toBe("account_mismatch");
    expect(count("doc_grants")).toBe(0);
  });
});

describe("picker token route", () => {
  it("AC-2.3 returns drive.file token, developerKey and appId; never the mail token", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1");
    stubFetch(() => ({ body: JSON.parse(fx("token-refresh-ok.json")) }));
    const res = await picker("acc1");
    expect(res.status).toBe(200);
    const text = await res.clone().text();
    const body = await res.json();
    expect(body.accessToken).toBe("DRIVE-AT-OLD");
    expect(body.developerKey).toBe("picker-key-xyz");
    expect(body.appId).toBe("1234567890");
    expect(body.expiresAt).toBeTruthy();
    expect(fetchCalls.length).toBe(0);
    expect(text).not.toContain("MAIL-AT-SECRET");
    expect(text).not.toContain("MAIL-RT-SECRET");
  });

  it("AC-2.3 refreshes the drive.file token when within 60 s of expiry", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1", 30_000);
    stubFetch(() => ({ body: JSON.parse(fx("token-refresh-ok.json")) }));
    const res = await picker("acc1");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.accessToken).toBe("DRIVE-AT-REFRESHED");
    expect(fetchCalls.length).toBe(1);
    expect(JSON.stringify(body)).not.toContain("MAIL-AT-SECRET");
    const sent = String(fetchCalls[0].init?.body);
    expect(sent).toContain("refresh_token=DRIVE-RT-OLD");
    expect(sent).not.toContain("MAIL-RT-SECRET");
    const { decrypt } = await import("@/lib/crypto");
    const row = db.prepare("SELECT access_token_enc a FROM doc_grants WHERE linked_account_id='acc1'").get() as { a: string };
    expect(decrypt(row.a)).toBe("DRIVE-AT-REFRESHED");
  });

  it("AC-2.3 does not refresh when 90 s from expiry (60 s boundary)", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1", 90_000);
    stubFetch(() => ({ body: JSON.parse(fx("token-refresh-ok.json")) }));
    const res = await picker("acc1");
    expect(res.status).toBe(200);
    expect((await res.json()).accessToken).toBe("DRIVE-AT-OLD");
    expect(fetchCalls.length).toBe(0);
  });

  it("AC-2.3 missing Origin returns 403", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1");
    const res = await picker("acc1", null);
    expect(res.status).toBe(403);
  });

  it("AC-2.3 another user's account id returns 404 with no token", async () => {
    seedUser("u1", true);
    seedUser("u2");
    await seedLinked("u2", "acc2");
    await seedGrant("u2", "acc2");
    stubFetch(() => ({ body: JSON.parse(fx("token-refresh-ok.json")) }));
    const res = await picker("acc2");
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain("DRIVE-AT");
    expect(text).not.toContain("accessToken");
    expect(fetchCalls.length).toBe(0);
  });

  it("AC-2.3 bad Origin returns 403", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1");
    const res = await picker("acc1", "https://evil.example");
    expect(res.status).toBe(403);
  });

  it("AC-2.3 no grant returns 404 needsConnect", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    const res = await picker("acc1");
    expect(res.status).toBe(404);
    expect((await res.json()).needsConnect).toBe(true);
  });

  it("AC-2.4 invalid_grant on refresh marks grant reauth and returns 409 needsConnect", async () => {
    seedUser("u1", true);
    await seedLinked("u1", "acc1");
    await seedGrant("u1", "acc1", 10_000);
    stubFetch(() => ({ status: 400, body: JSON.parse(fx("token-invalid-grant.json")) }));
    const res = await picker("acc1");
    expect(res.status).toBe(409);
    expect((await res.json()).needsConnect).toBe(true);
    const row = db.prepare("SELECT status FROM doc_grants WHERE linked_account_id='acc1'").get() as { status: string };
    expect(row.status).toBe("reauth");
  });
});
