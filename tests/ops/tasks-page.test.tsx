// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/tasks", useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

beforeEach(() => Object.assign(process.env, ENV));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("tasks page", () => {
  it("AC-3.5 says the hub is unavailable when it cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const { default: Page } = await import("@/app/(app)/ops/tasks/page");
    render(await Page());
    expect(screen.getByText(/hub unavailable/i)).toBeTruthy();
  });

  it("AC-3.1 shows tasks grouped by kind with the importance marker and source link", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const s = new URL(u).searchParams.get("status");
      return Response.json(s === "open" ? [
        { id: "a", source: "canvas", source_id: "1", lane: "personal", kind: "homework", title: "Essay draft", url: "https://canvas.test/a",
          due_at: "2026-12-01T17:00:00.000Z", estimate_min: 120, status: "open", important: true, meta: {} },
        { id: "b", source: "gmail", source_id: "2", lane: "personal", kind: "email", title: "Reply to advisor", url: null,
          due_at: null, estimate_min: null, status: "open", important: false, meta: {} },
      ] : []);
    }));
    const { default: Page } = await import("@/app/(app)/ops/tasks/page");
    render(await Page());
    expect(screen.getByRole("heading", { name: /homework/i })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /email/i })).toBeTruthy();
    expect(screen.getByText("Essay draft")).toBeTruthy();
    expect(screen.getByLabelText(/important/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /source/i }).getAttribute("href")).toBe("https://canvas.test/a");
  });
});
