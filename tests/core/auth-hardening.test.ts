import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appUrl } from "@/lib/auth/google";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
  }),
}));

describe("appUrl in production", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("defaults to https://golem.milovonklis.cc when APP_URL is missing (AC-1.1, AC-3.1)", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "");
    expect(appUrl().origin).toBe("https://golem.milovonklis.cc");
  });
  it("allows http localhost in dev", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_URL", "");
    expect(appUrl().origin).toBe("http://localhost:3000");
  });
  it("warns but does not throw for http APP_URL in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "http://planner.example.com");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(appUrl().origin).toBe("http://planner.example.com");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/https/));
    warn.mockRestore();
  });
});

describe("session hardening", () => {
  type Db = ReturnType<typeof import("@/lib/db").getDb>;
  let db: Db;
  const DAY = 86_400_000;
  beforeAll(async () => {
    process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "hard-")), "t.db");
    process.env.APP_URL = "http://localhost:3000";
    const mod = await import("@/lib/db");
    db = mod.getDb();
    mod.migrate(db);
  });
  afterAll(() => db?.close());
  afterEach(() => {
    vi.unstubAllEnvs();
    jar.clear();
  });

  async function seed(createdAgeDays: number) {
    const { createSession, SESSION_COOKIE } = await import("@/lib/auth/session");
    db.prepare("DELETE FROM auth_sessions").run();
    db.prepare("DELETE FROM users").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-1", "me@example.com");
    const { token, id } = await createSession("u1");
    db.prepare("UPDATE auth_sessions SET created_at=? WHERE id=?").run(
      new Date(Date.now() - createdAgeDays * DAY).toISOString(),
      id,
    );
    jar.set(SESSION_COOKIE, token);
    return id;
  }
  const exists = (id: string) => !!db.prepare("SELECT 1 FROM auth_sessions WHERE id=?").get(id);

  it("AC-1.7 rejects and deletes a session older than 90 days", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "me@example.com");
    const id = await seed(91);
    const { getSession } = await import("@/lib/auth/session");
    expect(await getSession()).toBeNull();
    expect(exists(id)).toBe(false);
  });

  it("AC-1.2 keeps a session (mfa_verified_at NULL) younger than 90 days", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "me@example.com");
    const id = await seed(10);
    const { getCurrentUser } = await import("@/lib/auth/session");
    expect((await getCurrentUser())?.email).toBe("me@example.com");
    expect(exists(id)).toBe(true);
  });

  it("AC-1.7 getSession deletes the session and returns null when the email is no longer allowed", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "other@example.com");
    const id = await seed(1);
    const { getSession } = await import("@/lib/auth/session");
    expect(await getSession()).toBeNull();
    expect(exists(id)).toBe(false);
  });
});
