import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { PLANNER_PAGE_PREFIXES, isPlannerApi, isPlannerPage, plannerEnabled } from "@/lib/planner-flag";

const APP = join(process.cwd(), "src/app");
const KEPT_API = ["/api/auth", "/api/health", "/api/ops", "/api/attachments"];

function routePaths(dir: string, file: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...routePaths(p, file));
    else if (e.name === file) {
      const segs = relative(APP, dir).split(sep).filter((s) => s && !/^\(.*\)$/.test(s));
      out.push("/" + segs.map((s) => s.replace(/^\[.*\]$/, "x")).join("/"));
    }
  }
  return out;
}

describe("plannerEnabled", () => {
  it.each([undefined, "", "0", "no", "false", "yes"])("off for %j", (v) => {
    expect(plannerEnabled({ PLANNER_ENABLED: v })).toBe(false);
  });
  it.each(["1", "true", " TRUE "])("on for %j", (v) => {
    expect(plannerEnabled({ PLANNER_ENABLED: v })).toBe(true);
  });
});

describe("route classification", () => {
  it("every API route is a planner API or a kept API", () => {
    const apis = routePaths(join(APP, "api"), "route.ts");
    expect(apis.length).toBeGreaterThan(50);
    for (const p of apis) {
      const kept = KEPT_API.some((k) => p === k || p.startsWith(k + "/"));
      expect(isPlannerApi(p) !== kept, p).toBe(true);
    }
    expect(isPlannerApi("/api/todos")).toBe(true);
    expect(isPlannerApi("/api/todos/1")).toBe(true);
    expect(isPlannerApi("/api/todosx")).toBe(false);
  });

  it("kept pages are not planner pages", () => {
    for (const p of ["/", "/ops", "/ops/work-mode", "/ops/work-mode/tasks", "/life", "/login", "/privacy", "/terms", "/calendarx", "/ops/chatx"]) {
      expect(isPlannerPage(p), p).toBe(false);
    }
  });

  it("every (app) page and onboarding is a planner page", () => {
    const pages = [...routePaths(join(APP, "(app)"), "page.tsx"), ...routePaths(join(APP, "onboarding"), "page.tsx")];
    expect(pages.length).toBeGreaterThan(15);
    for (const p of pages) expect(isPlannerPage(p), p).toBe(true);
    for (const p of PLANNER_PAGE_PREFIXES) {
      expect(isPlannerPage(p), p).toBe(true);
      expect(isPlannerPage(`${p}/x`), p).toBe(true);
    }
  });
});
