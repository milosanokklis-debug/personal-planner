// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectSummary } from "@ops-hub/client";
import type { BoardJob, BoardRepo, LaneBoard } from "@/lib/ops/work-mode-board";
import type { Card } from "@/lib/ops/work-mode-overview";
import { T0, closedJob, settled } from "../fixtures/checks";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "owner" }) }));
import BoardPage from "@/app/(work-mode)/ops/work-mode/board/page";
import { ProjectPane } from "@/components/work-mode/project-pane";
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { RepoPane } from "@/components/work-mode/repo-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { clearLaneMarks } from "@/lib/ops/checks";

const TEXT = "Checked by Taskmaster";
/** The mark's words, or the accessible name of its narrow form. */
const marks = (el: HTMLElement) => [...within(el).queryAllByText(TEXT), ...within(el).queryAllByRole("img", { name: TEXT })];
const row = (title: string, within_: HTMLElement = document.body) => within(within_).getAllByText(title)[0].closest("li")!;
const onlyTheFirstIsMarked = (list: HTMLElement = document.body) => {
  expect(marks(row("Job ok", list))).toHaveLength(1);
  expect(marks(row("Job plain", list))).toEqual([]);
};

const timelineCard = (id: string): Card => ({ id, title: `Job ${id}`, state: "done", column: "done", group: "acme/api", repo: "acme/api", relatedRepos: [], prUrls: [], createdAt: T0, closedAt: T0 });
const boardJob = (id: string, state: BoardJob["state"] = "done"): BoardJob => ({ id, title: `Job ${id}`, state, repo: "acme/api", relatedRepos: [], flags: [], openQuestions: 0, lastActivity: "2026-12-15T17:00:00Z" });
const repo = (jobs: BoardJob[]): BoardRepo => ({ repo: "acme/api", status: "idle", openQuestions: 0, lastActivity: null, jobs });
const board = (jobs: BoardJob[] = []): LaneBoard => ({ lane: "work", repos: [repo(jobs)], projects: [] });
const shell = (children: React.ReactNode, over: Partial<React.ComponentProps<typeof WorkShell>> = {}) =>
  render(<WorkShell lane="work" board={board()} marks={{ nav: true, checked: ["ok"], openTodos: 0 }} {...over}>{children}</WorkShell>);

let urls: URL[];
let oldHub: boolean;
beforeEach(() => {
  urls = [];
  oldHub = false;
  nav.query = "";
  clearLaneMarks();
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const url = new URL(String(u), "https://app.test");
    urls.push(url);
    if (url.pathname === "/v1/jobs/closed") return Response.json({ jobs: [closedJob("ok"), closedJob("plain")], next_cursor: null });
    if (oldHub && /checks|owner-todos/.test(url.pathname)) return Response.json({ error: "not_found", detail: "" }, { status: 404 });
    if (url.pathname === "/v1/checks") return Response.json({ checks: [settled("ok", "confirmed"), settled("plain", "problems")] });
    if (url.pathname === "/api/ops/board/timeline") return Response.json({ cards: [timelineCard("ok"), timelineCard("plain")], capped: false });
    if (url.pathname.startsWith("/api/ops/jobs/")) return Response.json({ job: { id: "ok", prompt: "Do it", handoff: null, brief: null, note: null, created_at: T0, progress: [] } });
    if (url.pathname === "/v1/owner-todos") return Response.json({ todos: [] });
    return Response.json([]);
  }));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the mark on the Board page", () => {
  const open = async (query: string) => { nav.query = query; render(await BoardPage({ searchParams: Promise.resolve({ period: "all" }) })); };

  it.each([["Board column", "view=board"], ["Done view", "view=done"], ["Projects view", "view=projects"]])("%s: only the job the Taskmaster confirmed has it, apart from its status", async (_, query) => {
    await open(query);
    onlyTheFirstIsMarked();
    for (const chip of document.querySelectorAll("[data-slot=status-chip]")) expect(chip.textContent).not.toContain(TEXT);
  });

  it("a project's timeline: the confirmed job has it, in its row and in the opened job", async () => {
    await open("lane=work&view=projects&project=acme/api&job=ok");
    const rowOf = (name: RegExp) => screen.findByRole("button", { name });
    expect(marks(await rowOf(/Job ok/))).toHaveLength(1);
    expect(marks(await rowOf(/Job plain/))).toEqual([]);
    const panel = await screen.findByRole("complementary", { name: "Job ok" });
    expect(await within(panel).findByText(TEXT)).toBeTruthy();
  });

  it("reads the checks as one list, never per job", async () => {
    await open("view=board");
    expect(urls.filter((u) => u.pathname === "/v1/checks")).toHaveLength(1);
    expect(urls.filter((u) => /\/jobs\/[^/]+\/check$/.test(u.pathname))).toEqual([]);
  });

  it("is nowhere with a hub that has no checks", async () => {
    oldHub = true;
    await open("view=board");
    expect(screen.getAllByText("Job ok").length).toBeGreaterThan(0);
    expect(marks(document.body)).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the mark on the other job lists", () => {
  it("repo page", () => {
    shell(<RepoPane lane="work" repo={repo([boardJob("ok"), boardJob("plain")])} />);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    onlyTheFirstIsMarked();
  });

  it("not on a job that is open again", () => {
    shell(<RepoPane lane="work" repo={repo([boardJob("ok", "building")])} />);
    expect(marks(document.body)).toEqual([]);
  });

  const job = (id: string) => ({ id, lane: "work" as const, repo: "acme/api", title: `Job ${id}`, state: "done" as const, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: "change" as const });
  const project = (over: Partial<Project>): Project => ({
    id: "p1", lane: "work", title: "Billing", proposal: "", doc: "", doc_version: 1, drive: "plan", state: "active", repos: ["acme/api"], idempotency_key: "k", created_by: "person:owner",
    created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", sections: [], estimate: null, jobs: [job("ok"), job("plain")], changes: [],
    usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, ...over,
  });
  const projectPane = (over: Partial<Project> = {}) => shell(<ProjectPane initial={{ project: project(over), cap: 50, share: null, schedules: [] }} />);

  it("project page: its jobs and its steps", () => {
    projectPane();
    fireEvent.click(screen.getByLabelText("Show closed jobs"));
    onlyTheFirstIsMarked(screen.getByRole("list", { name: "Project jobs" }));
    fireEvent.click(screen.getByLabelText("Show finished"));
    onlyTheFirstIsMarked(screen.getByRole("list", { name: "Sections" }));
  });

  it("project page: the job of a section", () => {
    const section = (id: string, position: number) => ({
      key: id, position, title: `Section ${id}`, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
      state: "failed" as const, job: { id, state: "done" as const, title: `Job ${id}`, pr_url: null, pr_urls: [] },
    });
    projectPane({ sections: [section("ok", 0), section("plain", 1)], jobs: [] });
    for (const id of ["ok", "plain"]) fireEvent.click(screen.getByRole("button", { name: new RegExp(`Details.*${id}`) }));
    onlyTheFirstIsMarked(screen.getByRole("list", { name: "Sections" }));
  });

  it("Projects page: the jobs under a project", () => {
    const summary: ProjectSummary = { id: "p1", lane: "work", title: "Billing", state: "active", drive: "plan", doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0, sections: { total: 1, done: 0, failed: 0, active: 1, ready: 0, blocked: 0, skipped: 0 } };
    const subjobs = { p1: [{ label: "Changes", jobs: [boardJob("ok"), boardJob("plain")] }] };
    shell(<ProjectsPane initial={{ lane: "work", projects: [summary], cap: 50, share: null, subjobs, next: {}, running: {} } as unknown as React.ComponentProps<typeof ProjectsPane>["initial"]} labels={null} />);
    fireEvent.click(screen.getByLabelText("Show closed jobs"));
    onlyTheFirstIsMarked(screen.getByRole("list", { name: "Jobs of Billing" }));
  });

  it("sidebar: its live jobs are never finished, so none has the mark", () => {
    shell(null, { board: board([boardJob("ok"), boardJob("plain"), boardJob("live", "building")]), sidebarView: "jobs" });
    const list = screen.getAllByRole("navigation", { name: "Live jobs" })[0];
    expect(within(list).getAllByRole("listitem").map((li) => within(li).getByRole("link").getAttribute("href"))).toEqual(["/ops/work-mode/job/live"]);
    expect(marks(list)).toEqual([]);
  });
});
