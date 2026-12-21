// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { ProjectsPane } from "@/components/work-mode/projects-pane";

const summary = (id: string, title: string, kind?: ProjectSummary["kind"]): ProjectSummary => ({
  id, lane: "work", title, state: "active", drive: "plan", doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0,
  sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 }, ...(kind ? { kind } : {}),
});
const DATA = {
  lane: "work" as const,
  projects: [summary("proj-1", "Billing", "coding"), summary("ws-1", "Trip research", "workspace"), summary("proj-0", "Old hub row")],
  cap: 50, share: null, subjobs: {}, next: {}, running: {},
};
let bodies: { url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  localStorage.clear();
  bodies = [];
  nav.push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") bodies.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ id: "ws-new" }, { status: 201 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Workspaces on the Projects page (hub v3.76)", () => {
  it("lists workspaces under Workspaces, apart from coding projects", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    const projects = screen.getByRole("list", { name: "Projects in the work lane" });
    const workspaces = screen.getByRole("list", { name: "Workspaces in the work lane" });
    expect(within(workspaces).getByText("Trip research")).toBeTruthy();
    expect(within(projects).queryByText("Trip research")).toBeNull();
    expect(within(projects).getByText("Billing")).toBeTruthy();
    expect(within(projects).getByText("Old hub row")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Workspaces" })).toBeTruthy();
  });

  it("New workspace POSTs kind workspace with no repos and opens it", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    const form = screen.getByRole("form", { name: "New workspace" });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Thesis sources" } });
    fireEvent.change(within(form).getByLabelText("Brief"), { target: { value: "Collect papers on X" } });
    fireEvent.click(within(form).getByRole("button", { name: /create workspace/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].url).toBe("/api/ops/projects");
    const { idempotency_key, ...rest } = bodies[0].body;
    expect(typeof idempotency_key).toBe("string");
    expect(rest).toEqual({ lane: "work", kind: "workspace", title: "Thesis sources", proposal: "Collect papers on X" });
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(expect.stringContaining("ws-new")));
  });
});
