import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Production with Access unset: an old session cookie must not open the site to a non-local request.
const state = vi.hoisted(() => ({ host: "golem.milovonklis.cc", cookie: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && state.cookie ? { name: n, value: state.cookie } : undefined) }),
  headers: async () => new Headers({ host: state.host }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "unset-session-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-owner", "sub-owner", "owner@example.com");
});
afterAll(() => db?.close());
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_URL", "https://golem.milovonklis.cc");
  vi.stubEnv("ALLOWED_EMAILS", "owner@example.com");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
  vi.stubEnv("ACCESS_AUD", "");
  vi.stubEnv("LOCAL_USER_EMAIL", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  state.host = "golem.milovonklis.cc";
  state.cookie = "";
});

describe("Access unset in production", () => {
  it("AC-1.6 an existing valid session cookie gives no user on a non-local request", async () => {
    const { createSession } = await import("@/lib/auth/session");
    const { token } = await createSession("u-owner", {});
    state.cookie = token;
    expect(await (await import("@/lib/auth/session")).getCurrentUser()).toBeNull();
  });

  it("AC-1.6 the same cookie still works on localhost", async () => {
    const { createSession } = await import("@/lib/auth/session");
    const { token } = await createSession("u-owner", {});
    state.cookie = token;
    state.host = "localhost:3000";
    vi.stubEnv("APP_URL", "http://localhost:3000");
    expect((await (await import("@/lib/auth/session")).getCurrentUser())?.id).toBe("u-owner");
  });

  it("AC-1.7 requireApiUser answers 403 (not 401) to a non-local request", async () => {
    const res = (await (await import("@/lib/auth/session")).requireApiUser()) as Response;
    expect(res.status).toBe(403);
  });
});
