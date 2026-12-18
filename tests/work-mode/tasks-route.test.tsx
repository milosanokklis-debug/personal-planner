// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lane } from "@/lib/ops/lane";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/tasks", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
const page = vi.hoisted(() => ({ requireUser: vi.fn(async () => ({ id: "owner", email: "x@x.test", name: null, picture: null })) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: page.requireUser }));
vi.mock("@/lib/ops/work-mode-page", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/work-mode-page")>()),
  pageLane: async () => "work",
  pageSidebarView: async () => "projects",
  sidebarBoard: async () => ({ board: { lane: "work", repos: [], projects: [] } }),
}));

import TasksPage from "@/app/(work-mode)/ops/work-mode/tasks/page";
import { WorkShell } from "@/components/work-mode/shell";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const ESSAY = { id: "hw1", source: "canvas", source_id: "c1", lane: "personal", kind: "homework", title: "Essay", url: null, due_at: null, estimate_min: null, status: "open", important: false, meta: {} };
const INVITE = { id: "p1", kind: "add", title: "Dinner with Ana", detail: {}, state: "pending", created_at: "2026-12-18T10:00:00Z", created_by: "d", decided_at: null, decided_by: null };

let paths: string[] = [];
let failing: Set<string>;
beforeEach(() => {
  Object.assign(process.env, ENV);
  paths = [];
  failing = new Set();
  page.requireUser.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    paths.push(url.pathname + url.search);
    if (failing.has(url.pathname)) throw new TypeError("fetch failed");
    if (url.pathname === "/v1/tasks") return Response.json(url.searchParams.get("status") === "open" ? [ESSAY] : []);
    if (url.pathname === "/v1/proposals") return Response.json([INVITE]);
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const props = { searchParams: Promise.resolve({ lane: "work" }) };
const region = (name: string) => screen.getByRole("region", { name });

describe("Tasks page", () => {
  it("calls requireUser, reads personal tasks and pending proposals, and renders them in the pane", async () => {
    render(await TasksPage(props));
    expect(page.requireUser).toHaveBeenCalled();
    expect([...paths].sort()).toEqual(["/v1/proposals?state=pending", "/v1/tasks?status=in_progress&lane=personal", "/v1/tasks?status=open&lane=personal"]);
    expect(within(region("Tasks")).getByRole("heading", { name: "Homework" })).toBeTruthy();
    expect(within(region("Tasks")).getByRole("listitem", { name: "Essay" })).toBeTruthy();
    expect(within(region("Invites to approve")).getByRole("listitem", { name: "Dinner with Ana" })).toBeTruthy();
  });

  it("a tasks read failure alerts in the tasks panel only", async () => {
    failing.add("/v1/tasks");
    render(await TasksPage(props));
    expect(within(region("Tasks")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(region("Invites to approve")).getByRole("listitem", { name: "Dinner with Ana" })).toBeTruthy();
  });

  it("a proposals read failure alerts in the invites panel only", async () => {
    failing.add("/v1/proposals");
    render(await TasksPage(props));
    expect(within(region("Invites to approve")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(region("Tasks")).getByRole("listitem", { name: "Essay" })).toBeTruthy();
  });
});

describe("Tasks rail link", () => {
  it.each<Lane>(["personal", "work", "hub"])("lane %s: a Tasks link to this lane's tasks view, current on that page", (lane) => {
    const board = { lane, repos: [], projects: [] } as unknown as LaneBoard;
    render(<WorkShell lane={lane} board={board} activeView="tasks"><p>page</p></WorkShell>);
    const links = screen.getAllByRole("link", { name: "Tasks" });
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) {
      expect(l.getAttribute("href")).toBe(`/ops/work-mode/tasks?lane=${lane}`);
      expect(l.getAttribute("aria-current")).toBe("page");
    }
  });
});
