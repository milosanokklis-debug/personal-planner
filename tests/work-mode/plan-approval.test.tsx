// @vitest-environment jsdom
import type { BoardOverview, Project } from "@ops-hub/client";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
import { KanbanPane } from "@/components/work-mode/kanban-pane";
import { ProjectPane } from "@/components/work-mode/project-pane";
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { planOf, type Plan } from "@/lib/ops/plan-approval";
import { jobView } from "@/lib/ops/work-mode-board";
import type { Job } from "@/lib/ops/job-state";

const section = (key: string, o = {}) => ({ key, position: 0, title: `Section ${key}`, summary: `Do ${key}`, repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null, created_at: "", updated_at: "", state: "ready", job: null, ...o });
const USAGE = { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 };
const PROJECT = {
  id: "P", lane: "work", title: "Billing", proposal: "Move invoices.", doc: "# How\n\nStep by step.", doc_version: 3, drive: "auto", state: "planning", mode: "managed", goal: "Invoices go through.",
  repos: ["acme/api"], idempotency_key: "k", created_by: "person:owner", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
  sections: [section("b", { position: 1, depends_on: ["a"] }), section("a")], estimate: { bucket: "L", reason: "Two repos", basis_job_ids: [], low_confidence: false }, jobs: [], changes: [], usage: USAGE, usage_manual: USAGE,
  limits: null, limits_draft: { rules: { money: "allow", new_job: "ask" }, notes: ["Never on Fridays"] },
} as unknown as Project;
const INFO: BoardOverview = { id: "P", lane: "work", kind: "project", name: "Billing", mode: "managed", goal: PROJECT.goal!, state: "planning", pm: null, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] }, progress: { open: 0, running: 0, done: 0, total: 0, sections: { done: 0, total: 2 } } };
const page = (plan: Plan | "failed" | null) => <KanbanPane initial={{ board: { board: INFO, jobs: {} }, boards: [INFO], readAt: "2026-12-28T12:00:00.000Z" }} plan={plan} />;
const plan = (o: Partial<Project> = {}) => planOf({ ...PROJECT, ...o })!;
const panel = () => within(screen.getByRole("region", { name: "Plan to approve" }));
const approve = () => panel().getByRole("button", { name: "Approve and start" }) as HTMLButtonElement;

let answer: () => Response;
let posts: { url: string; body: unknown }[];
beforeEach(() => {
  posts = [];
  answer = () => Response.json({});
  nav.refresh.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method !== "POST") return new Promise<Response>(() => {});
    posts.push({ url, body: JSON.parse(String(init.body)) });
    return answer();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the plan's approval on the board", () => {
  it("shows the goal, the sections in order, the doc, the estimate and every drafted limit and note", () => {
    render(page(plan()));
    const p = panel();
    expect(p.getByText("Invoices go through.")).toBeTruthy();
    expect(within(p.getByRole("list", { name: "Sections" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual([expect.stringMatching(/Section a.*Do a/), expect.stringMatching(/Section b.*after a.*Do b/)]);
    expect(p.getByText("Step by step.")).toBeTruthy();
    expect(p.getByRole("img", { name: /^Estimate L/ })).toBeTruthy();
    expect(within(p.getByRole("list", { name: "Limits" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Spend money: allowed", "Start new jobs: asks you", "Never on Fridays"]);
  });

  it("comes in full before the columns, with nothing to open first", () => {
    const job = { id: "a", lane: "work", repo: "acme/api", title: "Job a", state: "ready", pr_url: null, pr_urls: [], lease_expires_at: null, flags: [], open_questions: 0, priority: 2, board_id: "P", created_at: "2026-12-28T11:00:00.000Z", state_since: "2026-12-28T11:00:00.000Z", project_role: null } as const;
    render(<KanbanPane initial={{ board: { board: INFO, jobs: { ready: [{ ...job, pr_urls: [], flags: [] }] } }, boards: [INFO], readAt: "2026-12-28T12:00:00.000Z" }} plan={plan()} />);
    const shown = screen.getByRole("region", { name: "Plan to approve" });
    expect(approve()).toBeTruthy();
    expect(shown.compareDocumentPosition(screen.getByRole("region", { name: "Planned" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("without a draft it says which limits apply", () => {
    const { rerender } = render(page(plan({ limits_draft: null })));
    expect(panel().getByText(/No limits were drafted, so the defaults apply/)).toBeTruthy();
    rerender(page(plan({ limits_draft: null, limits: { version: 2, rules: { publish: "allow" }, notes: [] } })));
    expect(panel().getByText(/the limits you saved apply/)).toBeTruthy();
    expect(within(panel().getByRole("list", { name: "Limits" })).getByRole("listitem").textContent).toBe("Publish: allowed");
  });

  it("cannot be approved without a goal or a section, and says why", () => {
    render(page(plan({ goal: null })));
    expect(approve().disabled).toBe(true);
    expect(document.getElementById(approve().getAttribute("aria-describedby")!)?.textContent).toContain("no goal");
    cleanup();
    render(page(plan({ sections: [] })));
    expect(approve().disabled).toBe(true);
    expect(document.getElementById(approve().getAttribute("aria-describedby")!)?.textContent).toContain("no sections");
  });

  it("sends what it showed, reads the page again and says that the project started", async () => {
    const { rerender } = render(page(plan()));
    fireEvent.click(approve());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(posts).toEqual([{ url: "/api/ops/projects/P/start", body: { review: { goal: "Invoices go through.", limits_draft: PROJECT.limits_draft, doc_version: 3, limits: null, sections: [
      { key: "a", title: "Section a", summary: "Do a", repo: "acme/api", depends_on: [] }, { key: "b", title: "Section b", summary: "Do b", repo: "acme/api", depends_on: ["a"] }] } } }]);
    rerender(page(null));
    expect(screen.queryByRole("region", { name: "Plan to approve" })).toBeNull();
    expect(screen.getByText("The project is started.")).toBeTruthy();
  });

  it("a plan that changed meanwhile is read again, not started", async () => {
    answer = () => Response.json({ error: "plan_changed", detail: "changed" }, { status: 409 });
    render(page(plan()));
    fireEvent.click(approve());
    expect((await panel().findByRole("alert")).textContent).toContain("The plan changed after you opened it");
    expect(nav.refresh).toHaveBeenCalled();
    expect(screen.queryByText("The project is started.")).toBeNull();
  });

  it("shows the hub's own words for a refusal", async () => {
    answer = () => Response.json({ error: "owner_only", detail: "this start approves the project's limits, which only the owner does" }, { status: 403 });
    render(page(plan()));
    fireEvent.click(approve());
    expect((await panel().findByRole("alert")).textContent).toContain("which only the owner does");
    expect(approve().disabled).toBe(false);
  });

  it("a plan that could not be read says so, and a project past planning has none", () => {
    render(page("failed"));
    expect(screen.getByRole("alert").textContent).toContain("The plan could not be read.");
    cleanup();
    render(page(null));
    expect(screen.queryByText(/plan/i)).toBeNull();
    expect(planOf({ ...PROJECT, state: "active" } as Project)).toBeNull();
    expect(planOf({ ...PROJECT, mode: "classic" } as Project)).toBeNull();
  });
});

describe("the other start buttons", () => {
  const REVIEW = "/ops/work-mode/kanban/P#plan";
  const STARTS = "From then on the project runs, approves and merges by itself within its limits.";

  it("the review says what Approve and start does; a started project's page no longer does", () => {
    render(page(plan()));
    expect(screen.getByText(STARTS)).toBeTruthy();
    cleanup();
    render(<ProjectPane initial={{ project: { ...PROJECT, state: "active" } as Project, cap: 50, share: null, schedules: [] }} />);
    expect(screen.queryByText(STARTS)).toBeNull();
  });

  it("a managed project's page links to the review; a classic one starts as before", async () => {
    render(<ProjectPane initial={{ project: PROJECT, cap: 50, share: null, schedules: [] }} />);
    expect(screen.queryByRole("button", { name: "Start project" })).toBeNull();
    expect(screen.getByRole("link", { name: "Review the plan" }).getAttribute("href")).toBe(REVIEW);
    expect(screen.getByText(STARTS)).toBeTruthy();
    cleanup();
    render(<ProjectPane initial={{ project: { ...PROJECT, mode: "classic" } as Project, cap: 50, share: null, schedules: [] }} />);
    expect(screen.queryByRole("link", { name: "Review the plan" })).toBeNull();
    expect(screen.getByText(STARTS)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    await waitFor(() => expect(posts).toEqual([{ url: "/api/ops/projects/P/start", body: {} }]));
  });

  it("a managed row in the projects list links to the review; a classic one starts", () => {
    const row = (id: string, mode: "managed" | "classic") => ({ id, lane: "work" as const, title: `Project ${id}`, state: "planning" as const, mode, drive: "auto" as const, doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0, sections: { total: 1, done: 0, failed: 0, active: 0, ready: 1, blocked: 0, skipped: 0 } });
    render(<ProjectsPane labels={null} initial={{ lane: "work", projects: [row("P", "managed"), row("C", "classic")], cap: 50, share: { pct: 0, cap: 50, over: false, text: "", until: null }, subjobs: {}, next: {}, running: {} }} />);
    expect(screen.queryByRole("button", { name: "Start Project P" })).toBeNull();
    expect(screen.getByRole("link", { name: "Review the plan of Project P" }).getAttribute("href")).toBe(REVIEW);
    expect(screen.getByRole("button", { name: "Start Project C" })).toBeTruthy();
  });

  it("a managed project's plan job says that its start is a review", () => {
    const job = { id: "j1", lane: "work", repo: "acme/api", title: "Plan", prompt: "", state: "needs_answers", project_id: "P", project_role: "plan", questions: [], flags: [], progress: [] } as unknown as Job;
    expect(jobView(job, PROJECT).startProject).toEqual({ projectId: "P", managed: true });
    expect(jobView(job, { ...PROJECT, mode: "classic" } as Project).startProject).toEqual({ projectId: "P" });
  });
});
