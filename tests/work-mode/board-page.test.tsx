// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), query: "view=done" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
const page = vi.hoisted(() => ({ lane: "work", requireUser: vi.fn(async () => ({ id: "owner" })) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: page.requireUser }));
vi.mock("@/lib/ops/work-mode-page", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/work-mode-page")>()),
  pageLane: async () => page.lane,
  pageSidebarView: async () => "projects",
  pageLabelFilter: async () => null,
  sidebarBoard: async () => ({ board: { lane: "work", repos: [], projects: [] } }),
}));
import BoardPage from "@/app/(work-mode)/ops/work-mode/board/page";

const closed = (id: string, over = {}) => ({ id, lane: "work", repo: "o/web", related_repos: [], title: `Job ${id}`, state: "done", pr_url: null, pr_urls: [], project_id: null, project_role: null, auditor: null, agent: null, created_at: null, closed_at: "2026-12-15T17:00:00Z", ...over });
let urls: URL[];
let closedAnswer: () => Response;
beforeEach(() => {
  urls = [];
  page.lane = "work";
  nav.query = "view=done";
  closedAnswer = () => Response.json({ jobs: [closed("real"), closed("audit", { auditor: "deps" })], next_cursor: null });
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  page.requireUser.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const url = new URL(String(u));
    urls.push(url);
    if (url.pathname === "/v1/settings/hub-repos") return Response.json({ repos: ["o/hub"] });
    return url.pathname === "/v1/jobs/closed" ? closedAnswer() : Response.json([]);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const open = async (query: Record<string, string> = {}) => render(await BoardPage({ searchParams: Promise.resolve(query) }));

describe("the Board page", () => {
  it("checks the session before it reads the hub", async () => {
    page.requireUser.mockRejectedValueOnce(new Error("redirect"));
    await expect(BoardPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect");
    expect(urls).toEqual([]);
  });

  it("is in the rail right after Dashboard", async () => {
    await open();
    const names = screen.getAllByRole("link").map((a) => a.textContent);
    expect(names[names.indexOf("Dashboard") + 1]).toBe("Board");
    expect(screen.getAllByRole("link", { name: "Board" })[0].getAttribute("aria-current")).toBe("page");
  });

  it("hides routine jobs until the URL asks for them", async () => {
    await open();
    expect(screen.getByRole("link", { name: "Job real" }).getAttribute("href")).toBe("/ops/work-mode/job/real");
    expect(screen.queryByRole("link", { name: "Job audit" })).toBeNull();
    cleanup();
    await open({ routine: "1", period: "all" });
    expect(screen.getByRole("link", { name: "Job audit" })).toBeTruthy();
    const last = urls.filter((u) => u.pathname === "/v1/jobs/closed").at(-1)!;
    expect([last.searchParams.get("cancelled"), last.searchParams.get("since")]).toEqual(["1", null]);
  });

  it("offers only the hub repos for an idea on the hub lane", async () => {
    page.lane = "hub";
    nav.query = "view=board";
    await open();
    expect([...screen.getByLabelText<HTMLSelectElement>("Repo").options].map((o) => o.value)).toEqual(["", "o/hub"]);
  });

  it("shows an alert when the hub fails, and names the update an older hub needs", async () => {
    closedAnswer = () => Response.json({ error: "boom", detail: "" }, { status: 500 });
    await open();
    expect(screen.getByRole("alert").textContent).toContain("The hub answered with an error.");
    cleanup();
    closedAnswer = () => Response.json({ error: "not_found", detail: "" }, { status: 404 });
    await open();
    expect(screen.getByRole("alert").textContent).toContain("The hub needs an update before the Board works.");
  });
});
