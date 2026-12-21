// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
import { ProjectPane } from "@/components/work-mode/project-pane";

const LONG = `Billing ${"with invoices, refunds and tax rules ".repeat(10)}`.trim();
const PROJECT: Project = {
  id: "proj-1", lane: "work", title: "Billing", proposal: "Move invoices.", doc: "", doc_version: 1, drive: "plan", state: "active",
  repos: ["acme/api"], idempotency_key: "k", created_by: "person:owner", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
  sections: [], estimate: null, jobs: [], changes: [],
  usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 },
};
const page = (p: Partial<Project> = {}) => ({ project: { ...PROJECT, ...p }, cap: 50, share: null, schedules: [] });

let fail = false;
beforeEach(() => {
  fail = false;
  vi.stubGlobal("fetch", vi.fn(async () => (fail ? Response.json({ error: "hub_unavailable" }, { status: 503 }) : Response.json(PROJECT))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("project pane states", () => {
  it("empty: no sections, jobs or changes each say so", () => {
    render(<ProjectPane initial={page()} />);
    expect(screen.getByText("No sections yet: the planner writes them.")).toBeTruthy();
    expect(screen.getByText("No jobs yet.")).toBeTruthy();
    expect(screen.getByText("No changes yet.")).toBeTruthy();
  });

  it("error: a failed control shows an alert; a failed spawn keeps the typed title and prompt", async () => {
    fail = true;
    render(<ProjectPane initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(screen.getAllByRole("alert")[0].textContent).toContain("The hub is unavailable."));
    const form = within(screen.getByRole("form", { name: "Spawn job" }));
    fireEvent.change(form.getByRole("textbox", { name: "Title" }), { target: { value: "Refunds" } });
    fireEvent.change(form.getByRole("textbox", { name: "Prompt" }), { target: { value: "Add refunds" } });
    fireEvent.click(form.getByRole("button", { name: "Spawn job" }));
    await waitFor(() => expect(form.getByRole("alert").textContent).toContain("The hub is unavailable."));
    expect((form.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Refunds");
    expect((form.getByRole("textbox", { name: "Prompt" }) as HTMLTextAreaElement).value).toBe("Add refunds");
  });

  it("long titles: the heading clamps and job rows truncate, each with the full title as tooltip", () => {
    const job = { id: "job-1", lane: "work" as const, repo: "acme/api", title: LONG, state: "running" as const, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: "change" as const };
    render(<ProjectPane initial={page({ title: LONG, jobs: [job] })} />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.getAttribute("title")).toBe(LONG);
    expect(h1.className).toMatch(/line-clamp-/);
    for (const list of ["Running jobs", "Project jobs"]) {
      const row = within(screen.getByRole("list", { name: list })).getByText(LONG);
      expect(row.getAttribute("title")).toBe(LONG);
      expect(row.className).toMatch(/\btruncate\b/);
    }
  });
});
