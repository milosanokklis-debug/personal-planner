// @vitest-environment jsdom
import type { BoardJob, BoardOverview, FastFix } from "@ops-hub/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Loading from "@/app/(work-mode)/ops/work-mode/kanban/[id]/loading";
import { KanbanPane, NoSuchBoard } from "@/components/work-mode/kanban-pane";
import { kanbanCards, needsOf, timeLabel, type KanbanData } from "@/lib/ops/kanban-shape";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const NOW = "2026-12-28T12:00:00.000Z";
const before = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const job = (id: string, state: BoardJob["state"], o: Partial<BoardJob> = {}): BoardJob => ({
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
    expect(columns([job("a", "draft", { scheduled: { start_at: NOW, after_job_id: null, after_delay_min: null, trigger_failed: false, released_at: null, due_at: NOW } }), job("b", "draft")])).toEqual({ a: "planned", b: "ideas" });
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
  beforeEach(() => { vi.stubGlobal("fetch", () => new Promise(() => {})); });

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

describe("changing a priority", () => {
  let posts: { url: string; body: unknown; answer: (r: Response) => void }[];
  let polled: (r: Response) => void;
  const select = (title: string) => screen.getByRole<HTMLSelectElement>("combobox", { name: `Priority of ${title}` });
  const titles = () => within(screen.getByRole("region", { name: "Planned" })).getAllByRole("link").map((a) => a.textContent);
  const change = (title: string, to: string) => fireEvent.change(select(title), { target: { value: to } });
  const answer = (i: number, r: Response) => act(async () => posts[i].answer(r));
  const two = () => data([job("a", "ready", { created_at: before(20) }), job("b", "ready", { created_at: before(10) }), job("c", "done"), job("d", "dead"), job("e", "cancelled"), job("f", "failed")]);

  beforeEach(() => {
    posts = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => new Promise<Response>((ok) => {
      if (init.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)), answer: ok });
      else polled = ok;
    })));
  });

  it("only open jobs have the control", () => {
    render(<KanbanPane initial={two()} />);
    expect(screen.getAllByRole("combobox").map((s) => s.getAttribute("aria-label")).filter(Boolean)).toEqual(["Priority of Job a", "Priority of Job b"]);
    expect([...select("Job a").options].map((o) => o.text)).toEqual(["P0", "P1", "P2", "P3"]);
  });

  it("shows the new value and place at once, says it, and keeps the focus on the control", async () => {
    render(<KanbanPane initial={two()} />);
    select("Job b").focus();
    change("Job b", "0");
    expect(titles()).toEqual(["Job b", "Job a"]);
    expect(document.activeElement).toBe(select("Job b"));
    expect(screen.getByRole("status").textContent).toBe("Priority of Job b is now P0.");
    expect(posts.map((p) => [p.url, p.body])).toEqual([["/api/ops/jobs/b/priority", { priority: 0 }]]);
    await answer(0, Response.json({ id: "b", priority: 0 }));
    expect(select("Job b").value).toBe("0");
  });

  it("a refused change goes back and says why, with a way to reload the board", async () => {
    render(<KanbanPane initial={two()} />);
    change("Job b", "0");
    await answer(0, Response.json({ error: "bad_state" }, { status: 409 }));
    expect(select("Job b").value).toBe("2");
    expect(screen.getByRole("alert").textContent).toContain("Job b changed in the meantime, so it stays P2.");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Reload the board" }));
    await act(async () => polled(Response.json(data([job("b", "done")]))));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Priority of Job b" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })); // the button is gone
  });

  it("a poll does not take a refusal away before it is read", async () => {
    vi.useFakeTimers();
    render(<KanbanPane initial={two()} />);
    change("Job b", "0");
    await answer(0, Response.json({ error: "bad_state" }, { status: 409 }));
    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(screen.getByRole("alert").textContent).toContain("so it stays P2.");
  });

  it("quick changes of one job are sent in turn, and the last one wins", async () => {
    render(<KanbanPane initial={two()} />);
    change("Job b", "1");
    change("Job b", "0");
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }]);
    await answer(0, Response.json({}));
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }, { priority: 0 }]);
    await answer(1, Response.json({ error: "hub_unavailable" }, { status: 503 }));
    expect(select("Job b").value).toBe("1");
    expect(screen.getByRole("alert").textContent).toContain("The hub is unavailable. Job b stays P1.");
  });

  it("a poll that started before a change, or answers during one, does not overwrite it", async () => {
    vi.useFakeTimers();
    render(<KanbanPane initial={two()} />);
    await act(async () => vi.advanceTimersByTime(30_000));
    change("Job b", "0");
    await answer(0, Response.json({}));
    await act(async () => polled(Response.json(two())));
    expect(select("Job b").value).toBe("0");

    change("Job b", "1");
    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(select("Job b").value).toBe("1");
    await answer(1, Response.json({}));

    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(select("Job b").value).toBe("2");
  });

  it("drag targets show in the card's own column only, and a drop sets that priority", async () => {
    const { container } = render(<KanbanPane initial={two()} />);
    const targets = (column: string) => screen.getByRole("region", { name: column }).querySelectorAll("[data-drop-priority]").length;
    const card = screen.getByRole("link", { name: "Job b" }).closest("[draggable=true]")!;
    expect(screen.getByRole("link", { name: "Job c" }).closest("[draggable=true]")).toBeNull();
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(card, { dataTransfer });
    await waitFor(() => expect(targets("Planned")).toBe(4));
    expect(targets("Done")).toBe(0);
    expect(fireEvent.dragOver(screen.getByRole("region", { name: "Done" }), { dataTransfer })).toBe(true); // not taken: the browser refuses the drop
    const p1 = container.querySelector('[data-drop-priority="1"]')!;
    expect(fireEvent.dragOver(p1, { dataTransfer })).toBe(false);
    fireEvent.drop(p1, { dataTransfer });
    fireEvent.dragEnd(card, { dataTransfer });
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }]);
    expect(targets("Planned")).toBe(0);
  });
});

describe("keeping the board up to date", () => {
  let answers: (() => Promise<Response>)[];
  let hidden = false;
  const fetched = vi.fn();
  const tick = (ms = 30_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const network = (on: boolean) => act(async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(on);
    window.dispatchEvent(new Event(on ? "online" : "offline"));
  });
  const fails = (error: string, status: number) => async () => Response.json({ error }, { status });
  const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Priority of Job a" });
  const card = () => select().closest("li")!;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse(NOW) });
    answers = [];
    hidden = false;
    // The read when the page opens gets no answer unless a test gives one.
    fetched.mockReset().mockImplementation(() => answers.shift()?.() ?? new Promise(() => {}));
    vi.stubGlobal("fetch", fetched);
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("loading: says so", () => {
    render(<Loading />);
    expect(screen.getByRole("status").textContent).toContain("Loading the board…");
  });

  it("reads the board every 30 s and moves the clock, but not while the tab is hidden", async () => {
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    expect(card().textContent).toContain("Waiting 1h 30m");
    answers = [async () => Response.json(data([job("a", "running")]))];
    await tick();
    expect(fetched.mock.calls.map((c) => c[0])).toEqual(["/api/ops/kanban/p1", "/api/ops/kanban/p1"]);
    expect(within(screen.getByRole("region", { name: "In progress" })).getByRole("link", { name: "Job a" })).toBeTruthy();
    hidden = true;
    await tick(5 * 60_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("reads once when it opens: the browser's Back shows the page with its first data", async () => {
    answers = [async () => Response.json(data([job("a", "ready", { priority: 0 })]))];
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    await tick(0);
    expect(select().value).toBe("0");
  });

  it("going offline during a drag takes the targets away", async () => {
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    fireEvent.dragStart(card().querySelector("[draggable=true]")!, { dataTransfer: { setData: vi.fn() } });
    await tick(0);
    expect(document.querySelectorAll("[data-drop-priority]")).toHaveLength(4);
    await network(false);
    expect(document.querySelectorAll("[data-drop-priority]")).toHaveLength(0);
    fireEvent.dragEnd(card().firstElementChild!);
    answers = [async () => Response.json(data([job("a", "ready")]))];
    await network(true);
    expect(select().disabled).toBe(false);
    expect(document.querySelectorAll("[data-drop-priority]")).toHaveLength(0);
  });

  it("offline: keeps the cards, says when they were read, stops priority changes, and recovers at once", async () => {
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    await network(false);
    expect(screen.getByRole("alert").textContent).toMatch(/You are offline\..*as read Dec 28, 7:00 AM/);
    expect(select().disabled).toBe(true);
    expect(card().querySelector("[draggable=true]")).toBeNull();
    answers = [async () => Response.json(data([job("a", "ready", { priority: 1 })]))];
    await network(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect([select().disabled, select().value]).toEqual([false, "1"]);
  });

  it.each([
    ["the planner is unreachable", async () => { throw new TypeError("Failed to fetch"); }, "The planner did not answer."],
    ["the hub is down", fails("hub_unavailable", 503), "The hub is unavailable."],
    ["the hub answers with an error", fails("unavailable", 502), "The hub could not answer."],
    ["the hub is not configured", fails("hub_not_configured", 503), "The hub is not configured."],
    ["the hub is old", fails("old_hub", 503), "The hub needs an update before the Kanban boards work."],
    ["the board is gone", fails("no_board", 404), "This board is no longer on the hub."],
    ["the owner is signed out", fails("unauthorized", 401), "You are signed out. Reload the page to sign in."],
  ])("%s: keeps the last data, says so, and recovers by itself", async (_, failure, text) => {
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    answers = [failure, async () => Response.json(data([job("a", "ready")]))];
    await tick();
    expect(screen.getByRole("alert").textContent).toContain(text);
    expect(screen.getByRole("alert").textContent).toContain("as read Dec 28, 7:00 AM");
    expect(select().disabled).toBe(true);
    await tick(60_000);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(select().disabled).toBe(false);
  });
});

describe("fast fixes", () => {
  beforeEach(() => { vi.stubGlobal("fetch", () => new Promise(() => {})); });
  const fix = (o: Partial<FastFix> = {}): FastFix => ({
    id: "ff1", project_id: "p1", job_id: "a", lane: "work", repo: "acme/api", reason: "CI needs the new Node image", fast_pr: "https://github.com/acme/api/pull/31", fast_sha: "a", permanent_pr: null, permanent_sha: null,
    undo_pr: null, undo_sha: null, undo_reason: null, state: "merged", starter: "devops", started_by: "device:d1", created_at: before(60), updated_at: before(30), merged_at: before(30), permanent_at: null, undo_at: null, ended_at: null, ...o,
  });
  const show = (fast_fixes?: FastFix[]) => {
    const d = data([job("a", "ready")]);
    render(<KanbanPane initial={{ ...d, board: { ...d.board, fast_fixes } }} />);
    return screen.queryByRole("region", { name: "Fast fixes" });
  };

  it("lists the reason, the state and only the PRs there are", () => {
    const box = within(show([fix(), fix({ id: "ff2", reason: "Undo me", state: "undone", permanent_pr: "https://github.com/acme/api/pull/32", undo_pr: "https://github.com/acme/api/pull/33" })])!);
    const [one, two] = box.getAllByRole("listitem");
    expect(one.textContent).toContain("CI needs the new Node image");
    expect(one.textContent).toContain("Merged, waits for the permanent fix");
    expect(within(one).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://github.com/acme/api/pull/31"]);
    expect(two.textContent).toContain("Undone");
    expect(within(two).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([31, 32, 33].map((n) => `https://github.com/acme/api/pull/${n}`));
    expect(within(two).getByRole("link", { name: "Permanent PR #32 of Undo me" })).toBeTruthy();
  });

  it("links only to web addresses", () => {
    expect(within(show([fix({ fast_pr: "javascript:alert(1)" })])!).queryAllByRole("link")).toEqual([]);
  });

  it("shows nothing with none, or from an older hub", () => {
    expect(show([])).toBeNull();
    cleanup();
    expect(show()).toBeNull();
  });
});
