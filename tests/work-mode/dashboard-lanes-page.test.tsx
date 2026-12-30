// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import type { Lane } from "@/lib/ops/lane";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "owner", email: "x@x.test", name: null, picture: null }) }));

import WorkModeHome from "@/app/(work-mode)/ops/work-mode/page";

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

let paths: string[] = [];
beforeEach(() => {
  migrate(getDb()); // the page reads the user's time zone
  Object.assign(process.env, ENV);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    paths.push(url.pathname + url.search);
    if (url.pathname.endsWith("/admin/health")) return Response.json({ feeds: [] });
    if (["/v1/jobs", "/v1/projects", "/v1/tasks"].includes(url.pathname)) return Response.json([]);
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const home = (lane: Lane) => {
  paths = [];
  // The health read is cached for a minute across renders.
  (globalThis as { __opsHubAdminCache?: Map<string, unknown> }).__opsHubAdminCache?.clear();
  return WorkModeHome({ searchParams: Promise.resolve({ lane, view: "dashboard" }) });
};
const card = () => screen.queryByRole("region", { name: "Canvas and email" });
const cardReads = () => paths.filter((p) => p.endsWith("/admin/health") || (p.startsWith("/v1/tasks?") && p.includes("lane=personal")));
/** The first thing in the dashboard grid: the health wrapper when there is one, else the statistics. */
const firstPanel = () => screen.getByRole("region", { name: "Lane statistics" }).parentElement!.firstElementChild;

describe("lane dashboard: Canvas and email card", () => {
  it("personal: shows the card and makes its reads", async () => {
    render(await home("personal"));
    expect(card()).toBeTruthy();
    expect(cardReads()).toHaveLength(3);
  });

  it.each<Lane>(["hub", "work"])("%s: no card, no wrapper left behind, no card reads", async (lane) => {
    render(await home(lane));
    expect(card()).toBeNull();
    expect(firstPanel()).toBe(screen.getByRole("region", { name: "Lane statistics" }));
    expect(cardReads()).toEqual([]);
  });

  it("switching lanes shows and hides it each time", async () => {
    const { rerender } = render(await home("personal"));
    expect(card()).toBeTruthy();
    for (const [lane, shown] of [["work", false], ["personal", true], ["hub", false]] as const) {
      rerender(await home(lane));
      expect(card() !== null).toBe(shown);
    }
  });
});
