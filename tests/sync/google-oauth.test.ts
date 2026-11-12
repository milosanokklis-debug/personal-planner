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
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "goauth-")), "t.db");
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

describe("AC-4.1 start linking", () => {
  it("AC-4.1 redirects to Google with four scopes, offline access, consent prompt, PKCE and state cookie", async () => {
    seedUser("u1", true);
    const res = await startLink();
    expect([302, 303, 307]).toContain(res.status);
    const l = loc(res);
    expect(l.host).toBe("accounts.google.com");
    expect(l.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/integrations/google/callback`);
    const scopes = (l.searchParams.get("scope") ?? "").split(" ");
    for (const s of [
      "openid",
      "email",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/calendar.events",
    ]) expect(scopes, s).toContain(s);
    expect(l.searchParams.get("access_type")).toBe("offline");
    expect(l.searchParams.get("prompt")).toBe("consent");
    expect(l.searchParams.get("code_challenge")).toBeTruthy();
    expect(l.searchParams.get("code_challenge_method")).toBe("S256");
    const state = l.searchParams.get("state")!;
    expect(state).toBeTruthy();
    const sc = cookieNamed(res, "link_oauth_state")!;
    expect(sc).toContain(state);
    expect(sc).toMatch(/HttpOnly/i);
    expect(cookieNamed(res, "link_oauth_verifier")).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/Max-Age=600/i);
  });

  it("AC-4.1 unauthenticated request gets 401 or a login redirect", async () => {
    const res = await startLink();
    if (res.status === 401) return;
    expect([302, 303, 307]).toContain(res.status);
    expect(loc(res).pathname).toBe("/login");
  });
});

describe("AC-4.2 callback", () => {
  it("AC-4.2 valid callback upserts a row for the current user only, encrypted, active", async () => {
    seedUser("u1", true);
    seedUser("u2");
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com") }));
    const res = await callback();
    expect(loc(res).pathname).toBe("/accounts");
    expect(loc(res).searchParams.get("linked")).toBe("google");
    const rows = accounts();
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.user_id).toBe("u1");
    expect(r.provider).toBe("google");
    expect(r.external_id).toBe("sub-A");
    expect(r.account_email).toBe("a@gmail.com");
    expect(r.status).toBe("active");
    expect(r.last_error).toBeNull();
    expect(r.scopes).toContain("calendar.events");
    expect(r.access_token_enc).toBeTruthy();
    expect(r.refresh_token_enc).toBeTruthy();
    expect(JSON.stringify(r)).not.toContain("AT-new");
    expect(JSON.stringify(r)).not.toContain("RT-new");
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(r.access_token_enc!)).toBe("AT-new");
    expect(decrypt(r.refresh_token_enc!)).toBe("RT-new");
    expect(count("linked_accounts", "user_id='u2'")).toBe(0);
  });

  it.each([
    ["state mismatch", () => callback("evil", "st")],
    ["missing state cookie", () => callback("st", null)],
    ["missing verifier cookie", () => callback("st", "st", null)],
  ])("AC-4.2 %s -> no row and error redirect", async (_n, run) => {
    seedUser("u1", true);
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com") }));
    const res = await run();
    expect(loc(res).pathname).toBe("/accounts");
    expect(loc(res).searchParams.get("error")).toBeTruthy();
    expect(loc(res).searchParams.get("linked")).toBeNull();
    expect(count("linked_accounts")).toBe(0);
    expect(fetchCalls).toEqual([]);
  });

  it("AC-4.2 callback without a signed-in session redirects to /login and stores nothing", async () => {
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com") }));
    const res = await callback();
    expect(loc(res).pathname).toBe("/login");
    expect(count("linked_accounts")).toBe(0);
  });
});

describe("AC-4.3 multiple identities", () => {
  it("AC-4.3 two Google identities create two rows", async () => {
    seedUser("u1", true);
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com") }));
    await callback();
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-B", "b@gmail.com") }));
    await callback();
    expect(accounts().map((a) => a.external_id)).toEqual(["sub-A", "sub-B"]);
  });

  it("AC-4.3 relinking the same identity updates in place and sets active", async () => {
    seedUser("u1", true);
    stubFetch(() => ({ body: tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com") }));
    await callback();
    const first = accounts()[0];
    db.prepare("UPDATE linked_accounts SET status='reauth', last_error='invalid_grant'").run();
    stubFetch(() => ({ body: { ...tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com"), access_token: "AT-2", refresh_token: "RT-2" } }));
    await callback();
    const rows = accounts();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(first.id);
    expect(rows[0].status).toBe("active");
    expect(rows[0].last_error).toBeNull();
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(rows[0].access_token_enc!)).toBe("AT-2");
    expect(decrypt(rows[0].refresh_token_enc!)).toBe("RT-2");
  });

  it("AC-4.3 relink without a refresh token keeps the stored one", async () => {
    seedUser("u1", true);
    stubFetch(() => ({ body: { ...tokenBody("token-with-refresh.json", "sub-A", "a@gmail.com"), access_token: "AT-first" } }));
    await callback();
    const { decrypt } = await import("@/lib/crypto");
    const firstRow = accounts()[0];
    const before = firstRow.refresh_token_enc;
    const oldRefresh = JSON.parse(fx("token-with-refresh.json")).refresh_token as string;
    const oldAccess = decrypt(firstRow.access_token_enc!);
    const newAccess = JSON.parse(fx("token-no-refresh.json")).access_token as string;
    expect(JSON.parse(fx("token-no-refresh.json")).refresh_token).toBeUndefined();
    stubFetch(() => ({ body: tokenBody("token-no-refresh.json", "sub-A", "a@gmail.com") }));
    const res = await callback();
    expect(loc(res).search).not.toMatch(/error/i);
    const rows = accounts();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
    expect(decrypt(rows[0].access_token_enc!)).toBe(newAccess);
    expect(newAccess).not.toBe(oldAccess);
    expect(rows[0].refresh_token_enc).toBe(before);
    expect(decrypt(rows[0].refresh_token_enc!)).toBe(oldRefresh);
  });
});

async function seedLinked(userId: string, id: string, over: { expiresAt?: string; refresh?: string | null } = {}) {
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,'google',?,?,?,?,?,'active')",
  ).run(id, userId, `sub-${id}`, `${id}@gmail.com`, encrypt("AT-old"), over.refresh === null ? null : encrypt(over.refresh ?? "RT-old"), over.expiresAt ?? new Date(Date.now() - 60_000).toISOString());
}

describe("AC-4.4 token refresh", () => {
  it("AC-4.4 expired token is refreshed; new encrypted token and expiry stored", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ body: JSON.parse(fx("refresh-ok.json")) }));
    const { getAccessToken } = await import("@/lib/integrations/google/tokens");
    const r = await getAccessToken(db, "u1", "acc1");
    expect(r).toEqual({ ok: true, token: "AT-refreshed" });
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(String(fetchCalls[0].init?.body)).toContain("grant_type=refresh_token");
    const row = accounts()[0];
    expect(JSON.stringify(row)).not.toContain("AT-refreshed");
    const { decrypt } = await import("@/lib/crypto");
    expect(decrypt(row.access_token_enc!)).toBe("AT-refreshed");
    expect(Date.parse(row.expires_at!)).toBeGreaterThan(Date.now() + 30 * 60_000);
    expect(row.status).toBe("active");
  });

  it("AC-4.4 valid unexpired token is returned without network", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1", { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    stubFetch(() => ({ body: {} }));
    const { getAccessToken } = await import("@/lib/integrations/google/tokens");
    expect(await getAccessToken(db, "u1", "acc1")).toEqual({ ok: true, token: "AT-old" });
    expect(fetchCalls).toEqual([]);
  });

  it("AC-4.4 invalid_grant marks reauth with last_error and returns a typed failure without throwing", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    stubFetch(() => ({ status: 400, body: JSON.parse(fx("invalid-grant.json")) }));
    const { getAccessToken } = await import("@/lib/integrations/google/tokens");
    const r = await getAccessToken(db, "u1", "acc1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBeTruthy();
    const row = accounts()[0];
    expect(row.status).toBe("reauth");
    expect(row.last_error).toBeTruthy();
  });
});

describe("AC-4.5 unlink", () => {
  function seedData(userId: string, acc: string) {
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id) VALUES(?,?,?,?)").run(`cal-${acc}`, userId, acc, "primary");
    db.prepare("INSERT INTO email_items(id,user_id,linked_account_id,message_id) VALUES(?,?,?,?)").run(`em-${acc}`, userId, acc, "m1");
    const ins = db.prepare('INSERT INTO events(id,user_id,source,external_id,"start","end") VALUES(?,?,?,?,?,?)');
    ins.run(`ev-${acc}`, userId, "google", `${acc}:evt1`, T0, T0);
    ins.run(`mir-${acc}`, userId, "academic", `${acc}:period-1`, T0, T0);
    db.prepare('INSERT INTO academic_periods(id,user_id,linked_account_id,kind,title,"start","end",source,external_id) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(`ap-${acc}`, userId, acc, "term", "Fall", T0, T0, "google", `${acc}:term`);
  }

  it("AC-4.5 revokes best-effort, deletes the row and cascades, including events and mirrors", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    await seedLinked("u1", "acc2");
    seedData("u1", "acc1");
    seedData("u1", "acc2");
    stubFetch(() => ({ body: {} }));
    const { unlinkAccount } = await import("@/lib/integrations/accounts");
    expect(await unlinkAccount(db, "u1", "acc1")).toBe(true);
    const revoke = fetchCalls.find((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke"));
    expect(revoke).toBeTruthy();
    expect(revoke!.init?.method).toBe("POST");
    expect(count("linked_accounts", "id='acc1'")).toBe(0);
    expect(count("calendars", "linked_account_id='acc1'")).toBe(0);
    expect(count("email_items", "linked_account_id='acc1'")).toBe(0);
    expect(count("events", "external_id LIKE 'acc1:%'")).toBe(0);
    expect(count("academic_periods", "linked_account_id='acc1'")).toBe(0);
    // other account untouched
    expect(count("linked_accounts", "id='acc2'")).toBe(1);
    expect(count("calendars", "linked_account_id='acc2'")).toBe(1);
    expect(count("email_items", "linked_account_id='acc2'")).toBe(1);
    expect(count("events", "external_id LIKE 'acc2:%'")).toBe(2);
    expect(count("academic_periods", "linked_account_id='acc2'")).toBe(1);
  });

  it("AC-4.5 revoke failure does not stop the unlink", async () => {
    seedUser("u1");
    await seedLinked("u1", "acc1");
    seedData("u1", "acc1");
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    const { unlinkAccount } = await import("@/lib/integrations/accounts");
    expect(await unlinkAccount(db, "u1", "acc1")).toBe(true);
    expect(count("linked_accounts")).toBe(0);
    expect(count("events")).toBe(0);
  });

  it("AC-4.5 another user's account id is refused and nothing is deleted", async () => {
    seedUser("u1");
    seedUser("u2");
    await seedLinked("u2", "acc-other");
    seedData("u2", "acc-other");
    stubFetch(() => ({ body: {} }));
    const { unlinkAccount } = await import("@/lib/integrations/accounts");
    expect(await unlinkAccount(db, "u1", "acc-other")).toBe(false);
    expect(count("linked_accounts")).toBe(1);
    expect(count("calendars")).toBe(1);
    expect(count("email_items")).toBe(1);
    expect(count("events")).toBe(2);
    expect(count("academic_periods")).toBe(1);
    expect(fetchCalls).toEqual([]);
  });
});
