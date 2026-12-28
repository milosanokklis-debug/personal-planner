// @vitest-environment jsdom
import type { BoardJob, BoardOverview } from "@ops-hub/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KanbanPane, NoSuchBoard } from "@/components/work-mode/kanban-pane";
import { kanbanCards, needsOf, timeLabel, type KanbanData } from "@/lib/ops/kanban-shape";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const NOW = "2026-12-28T12:00:00.000Z";
const before = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const job = (id: string, state: BoardJob["state"], o: Partial<BoardJob> & { scheduled?: object } = {}): BoardJob => ({
  id, lane: "work", repo: "acme/api", title: `Job ${id}`, state, pr_url: null, pr_urls: [], lease_expires_at: null, flags: [], open_questions: 0, priority: 2,
  board_id: "p1", created_at: before(600), state_since: before(90), project_role: null, ...o,
});
const overview = (o: Partial<BoardOverview> = {}): BoardOverview => ({
  id: "p1", lane: "work", kind: "project", name: "Billing", mode: "managed", goal: "Every invoice goes through.", state: "active", pm: null,
  progress: { open: 2, running: 1, done: 3, total: 5, sections: { done: 1, total: 4 } }, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] }, ...o,
});
const GENERAL = overview({ id: "general-hub", lane: "hub", kind: "standing", name: "General", mode: null, goal: null, state: null, progress: { open: 2, running: 0, done: 6, total: 8 } });
function data(jobs: BoardJob[], info: BoardOverview = overview()): KanbanData {
  const by: KanbanData["board"]["jobs"] = {};
  for (const j of jobs) (by[j.state] ??= []).push(j);
  const { id, lane, kind, name, mode, goal, state } = info;
  return { board: { board: { id, lane, kind, name, mode, goal, state }, jobs: by }, boards: [GENERAL, info, overview({ id: "p2", name: "Search", mode: "classic" })], readAt: NOW };
}

describe("kanbanCards", () => {
  const columns = (jobs: BoardJob[]) => Object.fromEntries(kanbanCards(data(jobs)).map((c) => [c.id, c.column]));

  it("puts every state in its column", () => {
    const by = {
      ideas: ["draft"], planned: ["qualifying", "needs_answers", "awaiting_approval", "approved", "ready"],
      in_progress: ["claimed", "questions", "running", "building"], in_review: ["review"], done: ["done"], stopped: ["failed", "dead", "cancelled"],
    } as const;
    for (const [column, states] of Object.entries(by)) for (const s of states) expect(columns([job("a", s)]), s).toEqual({ a: column });
  });

  it("puts a scheduled draft in Planned", () => {
    expect(columns([job("a", "draft", { scheduled: { due_at: NOW } }), job("b", "draft")])).toEqual({ a: "planned", b: "ideas" });
  });

  it("sorts open jobs by priority then oldest first, and closed ones newest first", () => {
    const cards = kanbanCards(data([
      job("late", "ready", { created_at: before(10) }), job("early", "approved", { created_at: before(20) }), job("urgent", "ready", { priority: 0, created_at: before(1) }),
      job("old", "done", { priority: 0, state_since: before(50) }), job("new", "done", { priority: 3, state_since: before(5) }),
    ]));
    expect(cards.filter((c) => c.column === "planned").map((c) => c.id)).toEqual(["urgent", "early", "late"]);
    expect(cards.filter((c) => c.column === "done").map((c) => c.id)).toEqual(["new", "old"]);
  });

  it("keeps every PR once, web links only", () => {
    const prs = (o: Partial<BoardJob>) => kanbanCards(data([job("a", "review", o)]))[0].prUrls;
    expect(prs({ pr_url: "https://x.test/pull/1", pr_urls: ["https://x.test/pull/1", "https://y.test/pull/2"] })).toEqual(["https://x.test/pull/1", "https://y.test/pull/2"]);
    expect(prs({ pr_url: "https://x.test/pull/1" })).toEqual(["https://x.test/pull/1"]);
    expect(prs({ pr_url: "javascript:alert(1)" })).toEqual([]);
  });
});

describe("timeLabel", () => {
  it("says how long a job runs, waits or has been closed", () => {
    const at = (s: BoardJob["state"]) => timeLabel(job("a", s), Date.parse(NOW));
    for (const s of ["claimed", "questions", "running", "building"] as const) expect(at(s), s).toBe("Running 1h 30m");
    for (const s of ["draft", "qualifying", "needs_answers", "awaiting_approval", "approved", "ready", "review"] as const) expect(at(s), s).toBe("Waiting 1h 30m");
    for (const s of ["done", "failed", "dead", "cancelled"] as const) expect(at(s), s).toBe("Closed 1h 30m ago");
  });

  it("a clock behind the hub's does not count below zero", () => {
    expect(timeLabel(job("a", "running", { state_since: before(-3) }), Date.parse(NOW))).toBe("Running 0m");
  });
});

describe("needsOf", () => {
  const asks = (kind: "question" | "helpmee") => overview({ needs_owner: { questions: 1, helpmee: 0, approvals: 0, items: [{ job_id: "a", title: "Job a", kind }] } });

  it("says what a job needs from the owner", () => {
    expect(needsOf(job("a", "ready"), overview())).toBeNull();
    expect(needsOf(job("a", "awaiting_approval"), overview())).toEqual({ text: "Needs your approval", owner: true });
    expect(needsOf(job("a", "building", { flags: ["helpmee"] }), overview())).toEqual({ text: "Needs your help", owner: true });
    expect(needsOf(job("a", "needs_answers", { open_questions: 1 }), asks("question"))).toEqual({ text: "Needs your answer", owner: true });
  });

  it("an open question that is not in the owner's list is not called the owner's", () => {
    expect(needsOf(job("a", "building", { open_questions: 1 }), overview())).toEqual({ text: "Open question", owner: false });
    expect(needsOf(job("b", "building", { open_questions: 1 }), asks("question"))).toEqual({ text: "Open question", owner: false });
  });
});

describe("KanbanPane", () => {
  it("shows the goal, the jobs and sections done, and the columns with their cards", () => {
    render(<KanbanPane initial={data([job("a", "building", { pr_urls: ["https://github.com/acme/api/pull/7"] }), job("b", "done", { priority: 1 })])} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Billing");
    expect(screen.getByText("Every invoice goes through.")).toBeTruthy();
    expect(screen.getByText("3/5 jobs done")).toBeTruthy();
    expect(screen.getByText("1/4 sections done")).toBeTruthy();
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")).filter(Boolean)).toEqual(["Ideas", "Planned", "In progress", "In review", "Done", "Stopped"]);
    const card = within(within(screen.getByRole("region", { name: "In progress" })).getByRole("listitem"));
    expect(card.getByRole("link", { name: "Job a" }).getAttribute("href")).toBe("/ops/work-mode/job/a");
    expect(card.getByRole("link", { name: "PR #7 of Job a" })).toBeTruthy();
    expect(card.getByText("Running 1h 30m")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Done" })).getByText("P1")).toBeTruthy();
  });

  it("a board without a goal says so, and a standing board says its done count is a week's", () => {
    render(<KanbanPane initial={data([job("a", "ready")], GENERAL)} />);
    expect(screen.getByText("No goal")).toBeTruthy();
    expect(screen.getByText("6/8 jobs done (done in the last 7 days)")).toBeTruthy();
    expect(screen.queryByText(/sections done/)).toBeNull();
  });

  it("an empty board and an empty column each say so", () => {
    const { unmount } = render(<KanbanPane initial={data([])} />);
    expect(screen.getByText("No jobs on this board yet.")).toBeTruthy();
    expect(screen.queryAllByRole("region", { name: "Ideas" })).toEqual([]);
    unmount();
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    expect(within(screen.getByRole("region", { name: "Ideas" })).getByText("No jobs here.")).toBeTruthy();
  });

  it("the switcher lists every board by lane, marks the managed ones and the open one", () => {
    render(<KanbanPane initial={data([])} />);
    const nav = within(screen.getByRole("navigation", { name: "Boards", hidden: true }));
    expect(nav.getAllByRole("link", { hidden: true }).map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["BillingAI-managed", "/ops/work-mode/kanban/p1", "page"], ["Search", "/ops/work-mode/kanban/p2", null], ["General", "/ops/work-mode/kanban/general-hub", null],
    ]);
    expect(nav.getAllByRole("heading", { hidden: true }).map((h) => h.textContent)).toEqual(["Work", "Hub"]);
  });

  it("an unknown board says so and still offers the others", () => {
    render(<NoSuchBoard boards={data([]).boards} />);
    expect(screen.getByText("No such board")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Boards", hidden: true })).toBeTruthy();
  });
});
