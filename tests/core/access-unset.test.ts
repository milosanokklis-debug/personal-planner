import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// golem.example.com is the default public URL; with Access unset a production site refuses non-local requests.
const hdr = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(hdr.value),
}));

const req = (path: string, headers: Record<string, string> = {}, host = "golem.example.com") =>
  new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } });

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.stubEnv("PLANNER_ENABLED", "1");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
  vi.stubEnv("ACCESS_AUD", "");
  vi.stubEnv("ALLOWED_EMAILS", "owner@example.com");
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  (await import("@/lib/auth/access")).resetAccessCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  warn.mockRestore();
});

const proxyOf = async () => (await import("@/proxy")).proxy;
const warned = () => warn.mock.calls.some((c: unknown[]) => String(c[0]).includes("ACCESS_TEAM_DOMAIN") && String(c[0]).includes("ACCESS_AUD"));

describe("golem.example.com default and Access fail-closed", () => {
  it("AC-3.1 AC-1.1 in production with APP_URL unset, appUrl() is https://golem.example.com", async () => {
    vi.stubEnv("APP_URL", "");
    const { appUrl } = await import("@/lib/auth/google");
    expect(appUrl().origin).toBe("https://golem.example.com");
  });

  it("AC-1.2 Access unset in production: a non-local page or API request is 403 and a warning names the missing settings", async () => {
    vi.stubEnv("APP_URL", "https://golem.example.com");
    const proxy = await proxyOf();
    const page = await proxy(req("/calendar"));
    expect(page.status).toBe(403);
    expect((await proxy(req("/api/todos"))).status).toBe(403);
    // through the tunnel with Host rewritten to localhost: Cloudflare headers still make it non-local
    expect((await proxy(req("/calendar", { "cf-connecting-ip": "203.0.113.9" }, "localhost:3000"))).status).toBe(403);
    expect(warned()).toBe(true);
  });

  it("AC-1.3 Access unset in production: a loopback request with local mode still passes", async () => {
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.com");
    const proxy = await proxyOf();
    expect((await proxy(req("/calendar", {}, "localhost:3000"))).status).toBe(200);
  });

  it("AC-1.4 registering the server in production with Access unset logs the warning", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("DISABLE_SCHEDULER", "1");
    vi.stubEnv("DATABASE_PATH", join(mkdtempSync(join(tmpdir(), "reg-")), "t.db"));
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"));
    await (await import("@/instrumentation")).register();
    expect(warned()).toBe(true);
  });

  it("AC-1.5 outside production with Access unset, a non-local request is not refused", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_URL", "https://planner.example.com");
    const proxy = await proxyOf();
    expect((await proxy(req("/api/ops/replan", {}, "planner.example.com"))).status).toBe(200);
    expect((await proxy(req("/calendar", {}, "planner.example.com"))).status).toBe(307);
  });
});
