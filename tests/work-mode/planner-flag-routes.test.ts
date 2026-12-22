import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANNER_PAGE_PREFIXES } from "@/lib/planner-flag";
import { config, proxy } from "@/proxy";

const ORIGIN = "http://localhost:3000";
const TOKEN = "A".repeat(20) + "b_-" + "9".repeat(20);
const API = join(process.cwd(), "src/app/api");

function apiPaths(dir = API): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return apiPaths(p);
    if (e.name !== "route.ts") return [];
    return ["/api/" + relative(API, dir).split(sep).map((s) => s.replace(/^\[.*\]$/, "x")).join("/")];
  });
}

const KEPT_API = /^\/api\/(auth|health|ops|attachments)(\/|$)/;
const PLANNER_APIS = apiPaths().filter((p) => !KEPT_API.test(p));
const KEPT_APIS = apiPaths().filter((p) => KEPT_API.test(p));
const PLANNER_PAGES = PLANNER_PAGE_PREFIXES.flatMap((p) => [p, `${p}/x`]);
const KEPT_PAGES = ["/", "/login", "/privacy", "/terms", "/ops/work-mode", "/ops/work-mode/tasks", "/ops/work-mode/board", "/life", "/life/x"];

const matched = (path: string) => config.matcher.some((p: string) => new RegExp(`^${p.replace(/:path\*/g, ".*")}$`).test(path));
const call = (path: string) => proxy(new NextRequest(`${ORIGIN}${path}`, { headers: { cookie: `session=${TOKEN}` } }));
const toWorkMode = (res: Response) => res.status === 307 && res.headers.get("location") === `${ORIGIN}/ops/work-mode`;

beforeEach(() => vi.stubEnv("APP_URL", ORIGIN));
afterEach(() => vi.unstubAllEnvs());

describe("planner flag in the proxy", () => {
  it("lists every planner page and API, all in the matcher; kept APIs stay out of it", () => {
    expect(PLANNER_APIS.length).toBeGreaterThan(30);
    for (const p of [...PLANNER_PAGES, ...PLANNER_APIS]) expect(matched(p), p).toBe(true);
    for (const p of KEPT_APIS) expect(matched(p), p).toBe(false);
  });

  it.each(["", "0"])("flag off (%j): pages redirect to work mode, APIs answer 404 JSON", async (v) => {
    vi.stubEnv("PLANNER_ENABLED", v);
    for (const p of PLANNER_PAGES) expect(toWorkMode(await call(p)), p).toBe(true);
    for (const p of PLANNER_APIS) {
      const res = await call(p);
      expect(res.status, p).toBe(404);
      expect(await res.json(), p).toEqual({ error: "not_found" });
    }
  });

  it("flag on: pages and APIs pass through as before", async () => {
    vi.stubEnv("PLANNER_ENABLED", "1");
    for (const p of PLANNER_PAGES) {
      const res = await call(p);
      expect(res.headers.get("x-middleware-next"), p).toBe("1");
      expect(res.headers.getSetCookie().some((c) => c.startsWith(`session=${TOKEN}`)), p).toBe(true);
    }
    for (const p of PLANNER_APIS) expect((await call(p)).headers.get("x-middleware-next"), p).toBe("1");
  });

  it.each(["", "1"])("kept paths pass through with the flag %j", async (v) => {
    vi.stubEnv("PLANNER_ENABLED", v);
    for (const p of [...KEPT_PAGES, ...KEPT_APIS]) expect((await call(p)).headers.get("x-middleware-next"), p).toBe("1");
  });

  it("the Access gate still answers 403 before the planner redirect", async () => {
    vi.stubEnv("PLANNER_ENABLED", "");
    vi.stubEnv("ACCESS_TEAM_DOMAIN", "team.cloudflareaccess.com");
    vi.stubEnv("ACCESS_AUD", "aud");
    for (const p of ["/calendar", "/api/todos"]) {
      const res = await proxy(new NextRequest(`https://planner.example.com${p}`, { headers: { "cf-ray": "1" } }));
      expect(res.status, p).toBe(403);
    }
  });
});
