// @vitest-environment jsdom
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

async function regen(body?: unknown) {
  const mod = await import("@/app/api/auth/2fa/recovery-codes/route");
  const headers = new Headers({ "content-type": "application/json", cookie: cookieHeader(), origin: ORIGIN });
  h.reqHeaders = headers;
  return mod.POST(new NextRequest(`${ORIGIN}/api/auth/2fa/recovery-codes`, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) })) as Promise<Response>;
}
const failures = () =>
  (db.prepare("SELECT failed_attempts f FROM totp_credentials").get() as { f: number }).f;

describe("FIX-4", () => {
  it("FIX-4 missing code is 400 and not a failure", async () => {
    seedUser();
    seedSession();
    const { secret } = await enroll();
    db.prepare("UPDATE totp_credentials SET last_used_step=NULL").run();
    expect(failures()).toBe(0);
    for (const body of [{}, { code: "abc" }, { code: "12345" }]) {
      expect((await regen(body)).status).toBe(400);
      expect(failures()).toBe(0);
    }
    const bad = await regen({ code: await wrongCode(secret) });
    expect(bad.status).toBe(401);
    expect(failures()).toBe(1);
    const ok = await regen({ code: await nowCode(secret) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10);
  });
});

describe("FIX-5", () => {
  it("FIX-5 matcher covers protected paths", async () => {
    const text = readFileSync(resolve(process.cwd(), "src/proxy.ts"), "utf8");
    const names = (v: string) => {
      const m = text.match(new RegExp(`const ${v}\\s*=\\s*\\[([^\\]]*)\\]`));
      if (!m) throw new Error(`no ${v}`);
      return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    };
    const { config } = await import("@/proxy");
    const res = config.matcher.map((p: string) => new RegExp(`^${p.replace(/:path\*/g, ".*")}$`));
    const matched = (path: string) => res.some((r: RegExp) => r.test(path));
    const all = [...names("PROTECTED"), ...names("SESSION_ONLY")];
    expect(all.length).toBeGreaterThan(0);
    for (const n of all) {
      expect(matched(`/${n}`), `/${n}`).toBe(true);
      expect(matched(`/${n}/x`), `/${n}/x`).toBe(true);
    }
    expect(matched("/api/auth/2fa/recovery-codes")).toBe(true);
  });
});

describe("FIX-6", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  const CODES = Array.from({ length: 10 }, (_, i) => `code-${i}-abcd`);
  async function open(fetchImpl: () => Promise<Response>) {
    const fetchMock = vi.fn<typeof fetch>(fetchImpl);
    vi.stubGlobal("fetch", fetchMock);
    const { SecuritySettings } = await import("@/app/(app)/settings/security/security-settings");
    render(createElement(SecuritySettings, { initialDevices: [] }));
    fireEvent.click(screen.getByRole("button", { name: /regenerate recovery codes/i }));
    fireEvent.click(screen.getByRole("button", { name: /yes, replace codes/i }));
    const recoveryCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes("recovery-codes"));
    return { fetchMock, recoveryCalls };
  }
  const submit = (code = "123456") => {
    fireEvent.change(screen.getByLabelText(/authenticator code/i), { target: { value: code } });
    fireEvent.submit(screen.getByLabelText(/authenticator code/i).closest("form") ?? screen.getByLabelText(/authenticator code/i));
  };
  const reply = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("FIX-6 regenerate asks for a code", async () => {
    const { recoveryCalls } = await open(reply(200, { recoveryCodes: CODES }));
    const input = screen.getByLabelText(/authenticator code/i) as HTMLInputElement;
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(recoveryCalls()).toHaveLength(0);
    submit();
    await waitFor(() => expect(recoveryCalls()).toHaveLength(1));
    expect(JSON.parse(String(recoveryCalls()[0][1]?.body))).toEqual({ code: "123456" });
    expect(await screen.findByText(CODES[0])).toBeTruthy();
    expect(screen.getByRole("button", { name: /^copy/i })).toBeTruthy();
  });

  it("FIX-6 regenerate shows an error for an invalid code", async () => {
    await open(reply(401, { error: "invalid_code" }));
    submit();
    expect((await screen.findAllByText(/code/i, { selector: "p.text-danger" })).length).toBeGreaterThan(0);
  });

  it("FIX-6 regenerate shows locked on 429", async () => {
    await open(reply(429, { error: "locked" }));
    submit();
    expect(await screen.findByText(/locked/i)).toBeTruthy();
  });
});
