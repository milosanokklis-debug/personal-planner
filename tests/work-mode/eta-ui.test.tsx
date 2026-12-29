// @vitest-environment jsdom
import type { BoardJob as HubBoardJob, BoardOverview, Project, ProjectSection, ProjectSummary } from "@ops-hub/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import { BoardPane } from "@/components/work-mode/board-pane";
import { DashboardPane } from "@/components/work-mode/dashboard-pane";
import { DisplayProvider } from "@/components/work-mode/display";
import { EtaPlans, JobEta } from "@/components/work-mode/eta";
import { JobPane } from "@/components/work-mode/job-pane";
import { KanbanPane } from "@/components/work-mode/kanban-pane";
import { OverviewPane } from "@/components/work-mode/overview-pane";
import { ProjectPane } from "@/components/work-mode/project-pane";
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { RepoPane } from "@/components/work-mode/repo-pane";
import { WorkShell } from "@/components/work-mode/shell";
import type { Etas } from "@/lib/ops/etas";
import type { Job, JobState } from "@/lib/ops/job-state";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";
import { jobView, type BoardJob, type LaneBoard } from "@/lib/ops/work-mode-board";
import type { Card, ColumnKey } from "@/lib/ops/work-mode-overview";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const MIN = 60_000;
const at = new Date(NOW - 60 * MIN).toISOString();
const span = { lo: 30, hi: 60 };
const none = { lo: 0, hi: 0 };
const basis = "sized at 30-60 min";
const ETAS: Etas = {
  jobs: {
    b: { kind: "clock", runs: [{ start: NOW - 20 * MIN, span }], rest: none, rough: false, basis },
    n: { kind: "clock", runs: [{ start: NOW - 20 * MIN, span }], rest: span, rough: true, basis },
    w: { kind: "wait", left: span, waitsFor: "your approval", basis },
    u: { kind: "none", text: "No ETA yet · not sized, no history" },
  },
  projects: {
    p1: { kind: "clock", runs: [{ start: NOW - 20 * MIN, span }], rest: span, rough: true, basis: "1 job waits" },
    p2: { kind: "wait", left: span, waitsFor: "you to resume it", basis: "" },
  },
};
const JOB_TEXT = { b: "ETA ~3:10-3:40 PM EST", n: "Rough ETA ~3:40-4:40 PM EST", w: "~30-60 min left · waits for your approval", u: "No ETA yet · not sized, no history" };
const STATES: Record<string, JobState> = { b: "building", n: "approved", w: "awaiting_approval", u: "building", d: "done" };
const ids = Object.keys(STATES);

const frame = (ui: React.ReactNode, zone = "America/New_York") => <DisplayProvider zone={zone} now={NOW}><EtaPlans value={ETAS}>{ui}</EtaPlans></DisplayProvider>;
const show = (ui: React.ReactNode, zone?: string) => render(frame(ui, zone));
/** Every open job of the list has its line, and the finished one has none. */
const hasAll = (box: HTMLElement, of: string[] = Object.keys(JOB_TEXT)) => {
  for (const id of of) expect(within(box).getAllByTestId(`eta-${id}`)[0].textContent, id).toBe(JOB_TEXT[id as keyof typeof JOB_TEXT]);
  expect(within(box).queryByTestId("eta-d")).toBeNull();
};

const boardJob = (id: string): BoardJob => ({ id, title: `Job ${id}`, state: STATES[id], flags: [], openQuestions: 0, lastActivity: at, repo: "acme/api", relatedRepos: [] });
const LANE: LaneBoard = {
  lane: "work",
  repos: [{ repo: "acme/api", status: "running", openQuestions: 0, lastActivity: at, jobs: ids.map(boardJob) }],
  projects: [
    { id: "p1", title: "Checkout", state: "active", drive: "auto", label: null, done: 0, total: 3, unit: "jobs" },
    { id: "p2", title: "Search", state: "paused", drive: "auto", label: null, done: 0, total: 3, unit: "jobs" },
    { id: "p3", title: "Old", state: "done", drive: "auto", label: null, done: 3, total: 3, unit: "jobs" },
  ],
  etas: ETAS,
};
const job = (id: string, over: Record<string, unknown> = {}) => ({
  id, lane: "work", repo: "acme/api", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: STATES[id], lease_expires_at: null, attempts: 1, pr_url: null, note: null,
  questions: [], flags: [], progress: [], last_activity_at: at, created_at: at, ...over,
}) as unknown as Job;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: false });
  nav.query = "";
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AC-5.1 lists show each open job's ETA", () => {
  const cards = (): Card[] => {
    const column: Record<string, ColumnKey> = { b: "in_progress", n: "planned", w: "planned", u: "in_progress", d: "done" };
    return ids.map((id) => ({ id, title: `Job ${id}`, state: STATES[id], column: column[id], group: "acme/api", repo: "acme/api", relatedRepos: [], prUrls: [], createdAt: at, closedAt: id === "d" ? at : null }));
  };
  const board = (query: string) => {
    nav.query = query;
    return show(<BoardPane overview={{ lane: "work", capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }], cards: [...cards(), { ...cards()[0], id: "x", group: "p1" }] }} period="30" routine={false} repos={[]} />).container;
  };

  it("the sidebar's live jobs", () => {
    show(<WorkShell lane="work" board={LANE} sidebarView="jobs"><p>page</p></WorkShell>);
    hasAll(screen.getByRole("navigation", { name: "Live jobs" }));
  });

  it("a repo's jobs", () => {
    show(<RepoPane lane="work" repo={{ ...LANE.repos[0] }} />);
    hasAll(screen.getByRole("main", { hidden: true }) ?? document.body);
  });

  it("the Board's columns", () => hasAll(board("view=board")));

  it("the dashboard's jobs that need the owner", () => {
    show(<DashboardPane lane="work" initial={buildDashboard([job("w"), job("d")], "work", NOW, "America/New_York")} usage={null}>{null}</DashboardPane>);
    hasAll(document.body, ["w"]);
  });

  it("the Kanban cards", () => {
    const jobs: Record<string, HubBoardJob[]> = {};
    for (const id of ids) (jobs[STATES[id]] ??= []).push({
      id, lane: "work", repo: "acme/api", title: `Job ${id}`, state: STATES[id], pr_url: null, pr_urls: [], lease_expires_at: null, flags: [], open_questions: 0, priority: 2,
      board_id: "p1", created_at: at, state_since: at, project_role: null,
    } as HubBoardJob);
    const info = { id: "p1", lane: "work", kind: "project", name: "Checkout", mode: "classic", goal: null, state: "active" } as const;
    const overview = { ...info, pm: null, progress: { open: 4, running: 2, done: 1, total: 5 }, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] } } as BoardOverview;
    show(<KanbanPane initial={{ board: { board: info, jobs }, boards: [overview], readAt: at }} plan={null} />);
    hasAll(document.body);
    expect(screen.getByTestId("project-eta-p1").textContent).toBe("Rough ETA ~3:40-4:40 PM EST");
  });

  it("the overview's boards and the jobs that need the owner", () => {
    const board = {
      id: "p1", lane: "work", kind: "project", name: "Checkout", mode: "classic", goal: null, state: "active", pm: null, progress: { open: 1, running: 0, done: 0, total: 1 },
      needs_owner: { questions: 0, helpmee: 0, approvals: 1, items: [{ job_id: "w", title: "Job w", kind: "approval" }] },
    } as BoardOverview;
    render(<DisplayProvider zone="America/New_York" now={NOW}><OverviewPane initial={{ boards: [board], readAt: at, etas: ETAS }} /></DisplayProvider>);
    hasAll(document.body, ["w"]);
    expect(screen.getByTestId("project-eta-p1").textContent).toBe("Rough ETA ~3:40-4:40 PM EST");
  });

  it("the Board's project tile", () => {
    board("");
    expect(within(screen.getByRole("article", { name: "Checkout" })).getByTestId("project-eta-p1").textContent).toBe("Rough ETA ~3:40-4:40 PM EST");
  });
});

describe("AC-5.2 projects show their ETA", () => {
  const p1Text = "Rough ETA ~3:40-4:40 PM EST";
  const p2Text = "~30-60 min left · waits for you to resume it";

  it("the sidebar and the Projects list, none for a finished project", () => {
    const row = (id: string, title: string, state: ProjectSummary["state"]) => ({
      id, lane: "work", title, state, drive: "auto", doc_version: 1, updated_at: at, change_seq: 0, sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 },
    }) as ProjectSummary;
    const projects = [row("p1", "Checkout", "active"), row("p2", "Search", "paused"), row("p3", "Old", "done")];
    show(<WorkShell lane="work" board={LANE}><ProjectsPane labels={null} initial={{ lane: "work", projects, cap: 50, share: null, subjobs: {}, next: {}, running: {} }} /></WorkShell>);
    for (const place of [screen.getByRole("navigation", { name: "Projects" }), screen.getByRole("main")]) {
      expect(within(place).getByTestId("project-eta-p1").textContent).toBe(p1Text);
      expect(within(place).getByTestId("project-eta-p2").textContent).toBe(p2Text);
      expect(within(place).queryByTestId("project-eta-p3")).toBeNull();
    }
  });

  it("the project page: the full form in its header and the short form on its running, waiting, own and section jobs", () => {
    const section = (key: string, position: number, id: string) => ({
      key, position, title: `Section ${key}`, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null, created_at: at, updated_at: at, state: "active",
      job: { id, state: STATES[id], title: `Job ${id}`, pr_url: null, pr_urls: [] },
    }) as ProjectSection;
    const own = (id: string, role: string) => ({ id, lane: "work", repo: "acme/api", title: `Job ${id}`, state: STATES[id], pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: role }) as Project["jobs"][number];
    const usage = { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 };
    const project: Project = {
      id: "p1", lane: "work", title: "Checkout", proposal: "", doc: "", doc_version: 1, drive: "auto", state: "active", repos: ["acme/api"], idempotency_key: "k", created_by: "x", created_at: at, updated_at: at,
      sections: [section("a", 0, "b"), section("c", 1, "n")], estimate: null, jobs: [own("b", "section"), own("n", "section"), own("w", "change"), own("u", "change"), own("d", "change")], changes: [], usage, usage_manual: usage,
    };
    show(<ProjectPane initial={{ project, cap: 50, share: null, schedules: [] }} />);
    expect(within(screen.getByRole("banner")).getByTestId("project-eta-p1").textContent).toBe(`${p1Text} · 1 job waits`);
    expect(within(screen.getByRole("list", { name: "Running jobs" })).getByTestId("eta-b").textContent).toBe(JOB_TEXT.b);
    expect(within(screen.getByRole("list", { name: "Needs you" })).getByTestId("eta-w").textContent).toBe(JOB_TEXT.w);
    hasAll(screen.getByRole("list", { name: "Project jobs" }), ["w", "u"]);
    hasAll(screen.getByRole("list", { name: "Sections" }), ["b", "n"]);
  });
});

describe("AC-5.3 the job page", () => {
  it.each(Object.keys(JOB_TEXT))("shows job %s in full, without hover", (id) => {
    show(<JobPane initial={jobView(job(id))} />);
    expect(screen.getByTestId(`eta-${id}`).textContent).toBe(id === "u" ? JOB_TEXT.u : `${JOB_TEXT[id as keyof typeof JOB_TEXT]} · ${basis}`);
  });

  it("shows none for a finished job, and says so when an open job has no data yet", () => {
    show(<JobPane initial={jobView(job("d"))} />);
    expect(screen.queryByTestId("eta-d")).toBeNull();
    show(<JobPane initial={jobView(job("b", { id: "new" }))} />);
    expect(screen.getByTestId("eta-new").textContent).toBe("No ETA yet");
  });
});

describe("AC-5.4 the clock", () => {
  const eta = <JobEta id="b" state="building" />;

  it("follows the picked zone", () => {
    show(eta, "Europe/London");
    expect(screen.getByTestId("eta-b").textContent).toBe("ETA ~8:10-8:40 PM GMT");
  });

  it("the browser's first render is the server's, also when it hydrates past the range", () => {
    const html = renderToString(frame(eta));
    const box = document.createElement("div");
    box.innerHTML = html;
    document.body.append(box);
    vi.setSystemTime(NOW + 50 * MIN);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = act(() => hydrateRoot(box, frame(eta)));
    expect(box.textContent).toBe(JOB_TEXT.b);
    expect(error).not.toHaveBeenCalled();
    act(() => root.unmount());
    box.remove();
  });

  it("holds still while the range runs, then says it runs late, without a reload", () => {
    show(eta);
    act(() => vi.advanceTimersByTime(39 * MIN));
    expect(screen.getByTestId("eta-b").textContent).toBe(JOB_TEXT.b);
    act(() => vi.advanceTimersByTime(3 * MIN));
    expect(screen.getByTestId("eta-b").textContent).toBe("Running late · ETA ~4:10 PM EST");
  });
});
