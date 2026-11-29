// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const job = (id: string, lane: "work" | "personal") => ({
  id, lane, repo: "o/r", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [],
});
const device = (id: string, lane: "work" | "personal") => ({ id, name: `Dev ${id}`, lane, public_key: "k", created_at: "2026-11-25T00:00:00.000Z", last_heartbeat: null });

beforeEach(() => {
  Object.assign(process.env, ENV);
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const path = new URL(u).pathname;
    if (path === "/v1/jobs") return Response.json([job("pj", "personal"), job("wj", "work")]);
    if (path === "/v1/devices") return Response.json([device("pd", "personal"), device("wd", "work")]);
    return Response.json({ error: "not_found" }, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

async function renderPage(lane?: string) {
  const { default: Page } = await import("@/app/(app)/ops/jobs/page");
  const { container } = render(await Page(lane === undefined ? {} : { searchParams: Promise.resolve({ lane }) }));
  return container;
}
const selects = () => screen.getAllByRole("combobox", { name: "Lane" }).map((s) => (s as HTMLSelectElement).value);
const devices = () => [...within(screen.getByRole("region", { name: "Devices" })).getAllByRole("listitem")].map((li) => li.querySelector(".font-medium")?.textContent);

describe("/ops/jobs page", () => {
  it.each([undefined, "all", "junk"])("?lane=%s is the Personal tab: personal jobs, devices and forms only", async (lane) => {
    const c = await renderPage(lane);
    expect(screen.getByRole("link", { name: "Personal" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("link", { name: "All lanes" })).toBeNull();
    expect(screen.getByRole("link", { name: "Job pj" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Job wj" })).toBeNull();
    expect(devices()).toEqual(["Dev pd"]);
    expect(selects()).toEqual(["personal", "personal"]);
    expect(c.querySelector("[data-lane]")?.className).toContain("border-t-wm-green");
  });

  it("?lane=work is the Work tab: work jobs, devices and forms only", async () => {
    const c = await renderPage("work");
    expect(screen.getByRole("link", { name: "Work" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Job wj" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Job pj" })).toBeNull();
    expect(devices()).toEqual(["Dev wd"]);
    expect(selects()).toEqual(["work", "work"]);
    expect(c.querySelector("[data-lane]")?.className).toContain("border-t-wm-blue");
  });
});
