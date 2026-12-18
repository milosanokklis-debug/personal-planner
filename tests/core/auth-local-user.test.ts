import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
const host = vi.hoisted(() => ({ value: "localhost:3000" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
  }),
  headers: async () => new Headers({ host: host.value }),
}));

// Local single-user mode: LOCAL_USER_EMAIL names the one account, and only an APP_URL on localhost turns it on.
describe("local single-user mode", () => {
  type Db = ReturnType<typeof import("@/lib/db").getDb>;
  let db: Db;
  beforeAll(async () => {
    process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "local-")), "t.db");
    const mod = await import("@/lib/db");
    db = mod.getDb();
    mod.migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-owner", "sub-owner", "owner@example.com");
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-other", "sub-other", "other@example.com");
  });
  afterAll(() => db?.close());
  beforeEach(() => {
    vi.stubEnv("PLANNER_ENABLED", "1");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com,other@example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    jar.clear();
    host.value = "localhost:3000";
  });

  const current = async () => (await import("@/lib/auth/session")).getCurrentUser();

  it("AC-11.1 on localhost with LOCAL_USER_EMAIL, no cookie gives that user", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "Owner@Example.com");
    const u = await current();
    expect(u?.id).toBe("u-owner");
    expect(u?.email).toBe("owner@example.com");
  });

  it("AC-11.2 off localhost LOCAL_USER_EMAIL does nothing", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    vi.stubEnv("APP_URL", "https://planner.example.com");
    expect(await current()).toBeNull();
  });

  it("AC-11.3 an email with no account gives no user", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "nobody@example.com");
    expect(await current()).toBeNull();
  });

  it("AC-11.4 without LOCAL_USER_EMAIL a request with no cookie has no user", async () => {
    expect(await current()).toBeNull();
  });

  it("AC-11.5 in local mode a cookie for another account still gives only the local user", async () => {
    const { createSession, SESSION_COOKIE } = await import("@/lib/auth/session");
    const { token } = await createSession("u-other");
    jar.set(SESSION_COOKIE, token);
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    expect((await current())?.id).toBe("u-owner");
    expect((await (await import("@/lib/auth/session")).getSession())?.id).toBe("local");
    vi.stubEnv("LOCAL_USER_EMAIL", "");
    expect((await current())?.id).toBe("u-other");
  });

  it("AC-11.6 the proxy lets a page through without a cookie only in local mode", async () => {
    const { proxy } = await import("@/proxy");
    const req = () => new NextRequest("http://localhost:3000/calendar");
    const locationOf = (r: Response) => r.headers.get("location");
    expect(locationOf(await proxy(req()))).toBe("http://localhost:3000/login");
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    expect(locationOf(await proxy(req()))).toBeNull();
    vi.stubEnv("APP_URL", "https://planner.example.com");
    expect(locationOf(await proxy(req()))).toBe("https://planner.example.com/login");
  });

  it("AC-11.7 a request whose Host is not loopback gets no local user and is sent to /login", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    host.value = "planner.example.com";
    expect(await current()).toBeNull();
    const { proxy } = await import("@/proxy");
    const req = new NextRequest("http://localhost:3000/calendar", { headers: { host: "planner.example.com" } });
    expect((await proxy(req)).headers.get("location")).toBe("http://localhost:3000/login");
    for (const h of ["127.0.0.1:3000", "[::1]:3000"]) {
      host.value = h;
      expect((await current())?.id).toBe("u-owner");
    }
  });

  it("AC-11.8 with APP_URL unset LOCAL_USER_EMAIL does nothing", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    vi.stubEnv("APP_URL", "");
    expect(await current()).toBeNull();
  });

  it("AC-11.9 an account not in ALLOWED_EMAILS gets no local user", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    vi.stubEnv("ALLOWED_EMAILS", "other@example.com");
    expect(await current()).toBeNull();
  });
});
