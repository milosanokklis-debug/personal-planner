// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { ProjectsPane } from "@/components/work-mode/projects-pane";

const summary = (id: string, title: string, state: ProjectSummary["state"], drive: ProjectSummary["drive"], done: number, total: number): ProjectSummary => ({
  id, lane: "work", title, state, drive, doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0,
  sections: { total, done, failed: 0, active: 0, ready: total - done, blocked: 0, skipped: 0 },
});
const DATA = {
  lane: "work" as const,
  projects: [summary("proj-2", "Billing", "active", "plan", 1, 3), summary("proj-1", "Search", "planning", "auto", 0, 2)],
  cap: 50,
  share: { pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%" },
};
let calls: { url: string; method: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  calls = [];
  nav.push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url, method: init?.method ?? "GET", body });
    if (url === "/api/ops/projects") return Response.json({ id: "proj-new" }, { status: 201 });
    if (url === "/api/ops/settings") return Response.json({ hub: body, speech_engine: null });
    return Response.json({ error: "not_found" }, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Projects list page", () => {
  it("AC-3.1 an active project's row shows its estimate; a row without sizes says No estimate yet", () => {
    const sized = { ...summary("proj-3", "Sized", "active", "auto", 0, 1), sections: { total: 1, done: 0, failed: 0, active: 1, ready: 0, blocked: 0, skipped: 0 }, estimate: null, remaining: { open_jobs: 1, sized_jobs: 1, min_minutes: 30, max_minutes: 60 } };
    render(<ProjectsPane initial={{ ...DATA, projects: [sized, summary("proj-1", "Search", "active", "auto", 0, 2)] }} />);
    const eta = screen.getByTestId("project-eta-proj-3");
    expect(eta.textContent).toMatch(/^Est\. ~30-60 min left/);
    expect(eta.getAttribute("aria-label")).toMatch(/^Estimate:/);
    expect(screen.getByTestId("project-eta-proj-1").textContent).toBe("No estimate yet");
  });

  it("step 5: one entry per project with title, state, drive and section counts, linking to its page", () => {
    render(<ProjectsPane initial={DATA} />);
    const list = within(screen.getByRole("list", { name: "Projects in the work lane" }));
    const items = list.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    const billing = within(items[0]);
    expect(billing.getByRole("link", { name: /Billing/ }).getAttribute("href")).toBe("/ops/work-mode/project/proj-2");
    expect(items[0].textContent).toMatch(/active/);
    expect(items[0].textContent).toMatch(/plan/i);
    expect(items[0].textContent).toMatch(/1\/3 sections done/);
    expect(items[1].textContent).toMatch(/planning/);
    expect(items[1].textContent).toMatch(/auto/i);
    expect(items[1].textContent).toMatch(/0\/2 sections done/);
  });

  it("step 5: an empty lane says so", () => {
    render(<ProjectsPane initial={{ ...DATA, projects: [] }} />);
    expect(screen.getByText("No projects in this lane yet.")).toBeTruthy();
  });

  it("step 5: the New project form POSTs /api/ops/projects and opens the new project", async () => {
    render(<ProjectsPane initial={DATA} />);
    const form = within(screen.getByRole("form", { name: "New project" }));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Payments" } });
    fireEvent.change(form.getByLabelText("Proposal"), { target: { value: "Take card payments." } });
    fireEvent.change(form.getByLabelText(/^Repos/), { target: { value: "acme/api, acme/web" } });
    fireEvent.click(form.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/project/proj-new"));
    const post = calls.find((c) => c.url === "/api/ops/projects")!;
    expect(post.method).toBe("POST");
    expect(post.body).toMatchObject({ lane: "work", title: "Payments", proposal: "Take card payments.", repos: ["acme/api", "acme/web"] });
    expect(typeof post.body.idempotency_key).toBe("string");
  });

  it("step 5: the work lane's cap field shows the share and saves project_usage_cap_pct_work", async () => {
    render(<ProjectsPane initial={DATA} />);
    expect(screen.getByText("30% of the week, cap 50%")).toBeTruthy();
    const cap = screen.getByLabelText(/Usage cap/);
    expect((cap as HTMLInputElement).value).toBe("50");
    fireEvent.change(cap, { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/ops/settings")).toBe(true));
    const put = calls.find((c) => c.url === "/api/ops/settings")!;
    expect(put.method).toBe("PUT");
    expect(put.body).toEqual({ project_usage_cap_pct_work: 60 });
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("step 5: the personal lane's cap field saves project_usage_cap_pct", async () => {
    render(<ProjectsPane initial={{ ...DATA, lane: "personal" }} />);
    fireEvent.change(screen.getByLabelText(/Usage cap/), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/ops/settings")?.body).toEqual({ project_usage_cap_pct: 40 }));
  });
});
