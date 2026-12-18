import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error("REDIRECT:" + url);
  },
}));
vi.mock("@/components/shell/brand", () => ({ Brand: () => null }));
vi.mock("@/components/shell/mobile-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/shell/sidebar-nav", () => ({ SidebarNav: () => null }));
vi.mock("@/components/shell/user-menu", () => ({ UserMenu: () => null }));

describe("auth gate", () => {
  type Db = ReturnType<typeof import("@/lib/db").getDb>;
  let db: Db;
  beforeAll(async () => {
    process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "gate-")), "t.db");
    process.env.APP_URL = "http://localhost:3000";
    const mod = await import("@/lib/db");
    db = mod.getDb();
    mod.migrate(db);
  });
  afterAll(() => db?.close());
  beforeEach(() => vi.stubEnv("PLANNER_ENABLED", "1"));
  afterEach(() => {
    vi.unstubAllEnvs();
    jar.clear();
  });

  async function seed() {
    const { createSession, SESSION_COOKIE } = await import("@/lib/auth/session");
    db.prepare("DELETE FROM auth_sessions").run();
    db.prepare("DELETE FROM users").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-1", "me@example.com");
    const { token, id } = await createSession("u1");
    jar.set(SESSION_COOKIE, token);
    return id;
  }
  const exists = (id: string) => !!db.prepare("SELECT 1 FROM auth_sessions WHERE id=?").get(id);

  it("GATE-1 / AC-1.2 app layout renders for a session with mfa_verified_at NULL (no /2fa redirect)", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "me@example.com");
    await seed();
    const { setOnboardingStatus } = await import("@/lib/profile");
    setOnboardingStatus(db, "u1", "completed");
    const { default: AppLayout } = await import("@/app/(app)/layout");
    await expect(AppLayout({ children: null })).resolves.toBeTruthy();
  });

  it("GATE-2 app layout sends no session to /login", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "me@example.com");
    const { default: AppLayout } = await import("@/app/(app)/layout");
    await expect(AppLayout({ children: null })).rejects.toThrow("REDIRECT:/login");
  });

  it("GATE-3 / AC-1.7 de-listed email has no session in getSession", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "other@example.com");
    const id = await seed();
    const { getSession } = await import("@/lib/auth/session");
    expect(await getSession()).toBeNull();
    expect(exists(id)).toBe(false);
  });
});
