import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The container healthcheck must pass in production behind Cloudflare Access, where /login is 403 without a JWT.
const HOST = "golem.milovonklis.cc";
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "team.cloudflareaccess.com");
  vi.stubEnv("ACCESS_AUD", "aud-tag-123");
  vi.stubGlobal("fetch", async () => new Response("not found", { status: 404 }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("health path", () => {
  it("AC-4.1 GET /api/health is 200 {ok:true} in production with Access set and no JWT, and says nothing else", async () => {
    const route = await import("@/app/api/health/route").catch(() => null);
    expect(route, "the /api/health route exists").not.toBeNull();
    const res = await route!.GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":true}');
  });

  it("AC-4.2 /login is still 403 without a JWT, and the proxy matcher leaves /api/health to its route", async () => {
    const { proxy, config } = await import("@/proxy");
    const res = await proxy(new NextRequest(`https://${HOST}/login`, { headers: { host: HOST } }));
    expect(res.status).toBe(403);
    const matchers = config.matcher.map((m: string) => new RegExp(`^${m.replace(/:path\*/g, ".*")}$`));
    expect(matchers.some((r: RegExp) => r.test("/api/health"))).toBe(false);
    expect(matchers.some((r: RegExp) => r.test("/login"))).toBe(true);
  });

  it("AC-4.3 the Dockerfile healthcheck fetches /api/health, not /login", () => {
    const docker = readFileSync("Dockerfile", "utf8");
    const check = docker.split("\n").filter((l) => /HEALTHCHECK|CMD node -e/.test(l)).join("\n");
    expect(check).toContain("/api/health");
    expect(check).not.toContain("/login");
    const compose = readFileSync("docker-compose.yml", "utf8");
    if (/healthcheck:/.test(compose)) expect(compose).toContain("/api/health");
  });
});
