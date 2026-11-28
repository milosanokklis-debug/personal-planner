// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@ops-hub/client";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode/personal",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "Milo", picture: null }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "personal", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});
const OPEN = [
  task({ id: "p1", title: "Read chapter 4", kind: "homework", due_at: soon(2) }),
  task({ id: "p2", title: "Reply to landlord", kind: "email", important: true, url: "javascript:alert(1)" }),
  task({ id: "w1", title: "Write release notes", lane: "work", kind: "personal", due_at: soon(1) }),
];

beforeAll(async () => {
  const { getDb, migrate } = await import("@/lib/db");
  migrate(getDb());
});
beforeEach(async () => {
  Object.assign(process.env, ENV);
  (await import("@/lib/ops/work-mode")).resetWorkModeCache();
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    const key = url.pathname.replace("/v1/", "");
    if (key === "tasks") return ok(url.searchParams.get("status") === "open" ? OPEN : []);
    return ok([]);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("Personal tab", () => {
  it("shows only personal-lane tasks, grouped by kind, with deadlines", async () => {
    const { PersonalContent } = await import("@/components/work-mode/views");
    render(await PersonalContent());
    const tasks = screen.getByRole("region", { name: "Personal tasks" });
    expect(within(tasks).getByRole("region", { name: "Homework" }).textContent).toContain("Read chapter 4");
    expect(within(tasks).getByRole("region", { name: "Email" }).textContent).toContain("Reply to landlord");
    expect(screen.queryByText("Write release notes")).toBeNull();
    // an unsafe link is not rendered as a link
    expect(within(tasks).queryByRole("link", { name: "Reply to landlord" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Upcoming deadlines" })).getByText("Read chapter 4")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Due in 7 days" }).textContent).toContain("1");
  });
});
