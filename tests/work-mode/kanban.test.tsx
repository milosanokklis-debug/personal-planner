// @vitest-environment jsdom
import type { BoardJob, BoardOverview, FastFix } from "@ops-hub/client";
import type * as React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Loading from "@/app/(work-mode)/ops/work-mode/kanban/[id]/loading";
import { KanbanPane, NoSuchBoard } from "@/components/work-mode/kanban-pane";
import { KANBAN_OPEN_COOKIE, kanbanCards, needsOf, openColumns, timeLabel, type KanbanData } from "@/lib/ops/kanban-shape";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const forget = () => { document.cookie = `${KANBAN_OPEN_COOKIE}=; path=/; max-age=0`; };
afterEach(() => { cleanup(); forget(); vi.useRealTimers(); vi.unstubAllGlobals(); });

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
  return { board: { board: { id, lane, kind, name, mode, goal, state }, jobs: by }, boards: lane === "hub" ? [GENERAL] : [info, overview({ id: "p2", name: "Search", mode: "classic" })], readAt: NOW };
}

const fastFix = (o: Partial<FastFix> = {}): FastFix => ({
  id: "ff1", project_id: "p1", job_id: "a", lane: "work", repo: "acme/api", reason: "CI needs the new Node image", fast_pr: "https://github.com/acme/api/pull/31", fast_sha: "a", permanent_pr: null, permanent_sha: null,
  undo_pr: null, undo_sha: null, undo_reason: null, state: "merged", starter: "devops", started_by: "device:d1", created_at: before(60), updated_at: before(30), merged_at: before(30), permanent_at: null, undo_at: null, ended_at: null, ...o,
});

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

  it("puts what waits for the owner first in every column, then today's order", () => {
    const cards = kanbanCards(data([
      job("urgent", "ready", { priority: 0 }), job("approve", "awaiting_approval", { priority: 3 }),
      job("first", "building", { priority: 1 }), job("asks", "building", { open_questions: 1 }), job("help", "building", { priority: 3, flags: ["helpmee"] }),
      job("new", "dead", { state_since: before(5) }), job("stuck", "failed", { state_since: before(50), flags: ["helpmee"] }),
    ]));
    const ids = (column: string) => cards.filter((c) => c.column === column).map((c) => c.id);
    expect(ids("planned")).toEqual(["approve", "urgent"]);
    expect(ids("in_progress")).toEqual(["help", "first", "asks"]); // an open question that is not the owner's keeps its place
    expect(ids("stopped")).toEqual(["stuck", "new"]);
  });
});

describe("openColumns", () => {
  it("reads the saved choice, and a bad one gives the default: none open", () => {
    expect(openColumns(JSON.stringify(["done", "ideas"]))).toEqual(["done", "ideas"]);
    expect(openColumns(encodeURIComponent('["done"]'))).toEqual(["done"]);
    for (const bad of [undefined, "", "%", "{", "null", '"done"', '["planned"]', '["done",1]']) expect(openColumns(bad), String(bad)).toEqual([]);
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
    expect(card.getByText("building")).toBeTruthy();
    expect(card.getByText("Running 1h 30m")).toBeTruthy();
  });

  it("a card has its title, state, need and age only: no priority and no PR", () => {
    render(<KanbanPane initial={data([job("a", "awaiting_approval", { pr_urls: ["https://github.com/acme/api/pull/7"] })])} />);
    const card = within(screen.getByRole("region", { name: "Planned" })).getByRole("listitem");
    expect(within(card).queryByRole("combobox")).toBeNull();
    expect(within(card).getAllByRole("link").map((a) => a.textContent)).toEqual(["Job a"]);
    expect(card.textContent).toBe("Job aNeeds your approvalawaiting approvalWaiting 1h 30m");
  });

  it("only a card that waits for the owner has the mark beside its words", () => {
    render(<KanbanPane initial={data([job("a", "awaiting_approval"), job("b", "building", { open_questions: 1 })])} />);
    const mark = (text: string) => screen.getByText(text).querySelector("svg");
    expect(mark("Needs your approval")).toBeTruthy();
    expect(mark("Open question")).toBeNull();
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

  it("the switcher lists the boards it gets, marks the managed ones and the open one, and names the lane once", () => {
    render(<KanbanPane initial={data([])} />);
    const nav = within(screen.getByRole("navigation", { name: "Boards", hidden: true }));
    expect(nav.getAllByRole("link", { hidden: true }).map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["BillingAI-managed", "/ops/work-mode/kanban/p1", "page"], ["Search", "/ops/work-mode/kanban/p2", null],
    ]);
    expect(nav.queryAllByRole("heading", { hidden: true })).toEqual([]);
    expect(screen.getByText("work lane")).toBeTruthy();
  });

  it("an unknown board says so and still offers the others", () => {
    render(<NoSuchBoard boards={data([]).boards} />);
    expect(screen.getByText("No such board")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Boards", hidden: true })).toBeTruthy();
  });
});

describe("the columns", () => {
  beforeEach(() => { vi.stubGlobal("fetch", () => new Promise(() => {})); });
  const jobs = () => [job("i", "draft"), job("p", "ready"), job("r", "building"), job("v", "review"), job("d1", "done"), job("d2", "done"), job("s", "failed", { flags: ["helpmee"] })];
  const toggle = (title: string) => within(screen.getByRole("region", { name: title })).queryByRole("button");
  const state = () => ["Ideas", "Planned", "In progress", "In review", "Done", "Stopped"].map((t) => toggle(t)?.getAttribute("aria-expanded") ?? "always");

  it("at first the active ones are open, and the others are a count that also says what waits for the owner", () => {
    render(<KanbanPane initial={data(jobs())} />);
    expect(state()).toEqual(["false", "always", "always", "always", "false", "false"]);
    expect(toggle("Ideas")!.textContent).toBe("Ideas1");
    expect(toggle("Done")!.textContent).toBe("Done2");
    expect(toggle("Stopped")!.textContent).toBe("Stopped11 needs you");
  });

  it("an opened column stays open on the next visit and on another board, until it is closed", () => {
    const { unmount } = render(<KanbanPane initial={data(jobs())} />);
    toggle("Done")!.focus();
    fireEvent.click(toggle("Done")!);
    expect(state()).toEqual(["false", "always", "always", "always", "true", "false"]);
    expect(document.activeElement).toBe(toggle("Done"));
    unmount();
    const second = render(<KanbanPane initial={data(jobs(), GENERAL)} />);
    expect(state()).toEqual(["false", "always", "always", "always", "true", "false"]);
    fireEvent.click(toggle("Done")!);
    second.unmount();
    render(<KanbanPane initial={data(jobs())} />);
    expect(toggle("Done")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("the server renders the saved choice, so the page does not jump", async () => {
    const { renderToString } = await import("react-dom/server");
    vi.stubGlobal("document", undefined);
    const html = renderToString(<KanbanPane initial={data(jobs())} openColumns={["done"]} />);
    vi.unstubAllGlobals();
    const page = new DOMParser().parseFromString(html, "text/html");
    expect([...page.querySelectorAll("section[aria-label] h2 button")].map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"]);
  });

  it("the phone's Column choice has every column with its count", () => {
    render(<KanbanPane initial={data(jobs())} />);
    expect([...screen.getByRole<HTMLSelectElement>("combobox", { name: "Column" }).options].map((o) => o.text)).toEqual([
      "Ideas (1)", "Planned (1)", "In progress (1)", "In review (1)", "Done (2)", "Stopped (1), 1 needs you",
    ]);
  });

  it("the phone says which other columns have jobs that wait for the owner", () => {
    render(<KanbanPane initial={data([...jobs(), job("p2", "awaiting_approval"), job("p3", "awaiting_approval")])} />);
    const note = () => screen.queryByText(/^Waiting for you:/)?.textContent;
    expect(note()).toBe("Waiting for you: 2 in Planned, 1 in Stopped");
    fireEvent.change(screen.getByRole("combobox", { name: "Column" }), { target: { value: "planned" } });
    expect(note()).toBe("Waiting for you: 1 in Stopped");
  });
});

describe("the details above the columns", () => {
  beforeEach(() => { vi.stubGlobal("fetch", () => new Promise(() => {})); });
  const LONG = "Every invoice goes through the new provider. ".repeat(12).trim();
  const show = () => {
    const d = data([job("a", "building")], overview({ goal: LONG }));
    render(<KanbanPane initial={{ ...d, board: { ...d.board, fast_fixes: [fastFix()] } }} />);
  };
  const button = (name: string) => screen.getByRole("button", { name });

  it("the goal, the fast fixes and the PM chat open one at a time, and close again", () => {
    show();
    const names = ["Goal", "Fast fixes (1)", "Message the PM of Billing"];
    const open = () => names.filter((n) => button(n).getAttribute("aria-expanded") === "true");
    expect(open()).toEqual([]);
    expect(screen.queryByRole("region", { name: "Goal" })).toBeNull();
    fireEvent.click(button("Goal"));
    expect(screen.getByRole("region", { name: "Goal" }).textContent).toContain(LONG);
    fireEvent.click(button("Fast fixes (1)"));
    expect(open()).toEqual(["Fast fixes (1)"]);
    expect(screen.getByRole("region", { name: "Fast fixes" }).textContent).toContain("CI needs the new Node image");
    fireEvent.click(button("Message the PM of Billing"));
    expect(open()).toEqual(["Message the PM of Billing"]);
    expect(screen.getByRole("log", { name: "Chat with the PM of Billing" })).toBeTruthy();
    fireEvent.click(button("Message the PM of Billing"));
    expect(open()).toEqual([]);
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("a poll that ends the PM's part closes the open chat with its button", async () => {
    vi.useFakeTimers();
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", (url: string) => new Promise<Response>((ok) => { if (url.startsWith("/api/ops/kanban/")) answer = ok; }));
    show();
    fireEvent.click(button("Message the PM of Billing"));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => answer(Response.json(data([job("a", "building")], overview({ mode: "classic" })))));
    expect(screen.queryByRole("button", { name: "Message the PM of Billing" })).toBeNull();
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("each open part comes before the columns, and is what its button controls", () => {
    show();
    fireEvent.click(button("Goal"));
    const goal = screen.getByRole("region", { name: "Goal" });
    expect(goal.compareDocumentPosition(screen.getByRole("region", { name: "Planned" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.getElementById(button("Goal").getAttribute("aria-controls")!)!.contains(goal)).toBe(true);
  });
});

/** Lets the timer of a drag's start run, on the real clock or a fake one. */
const settle = () => act(async () => { await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(1) : new Promise((r) => setTimeout(r, 1))); });
const cardOf = (title: string) => screen.getByRole("link", { name: title }).closest("div[draggable]");
const targets = (within: ParentNode = document) => within.querySelectorAll("[data-drop-priority]");
const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
async function dragTo(title: string, priority: number) {
  const card = cardOf(title)!;
  fireEvent.dragStart(card, { dataTransfer });
  await settle();
  fireEvent.drop(targets()[priority], { dataTransfer });
  fireEvent.dragEnd(card, { dataTransfer });
}

describe("changing a priority by drag", () => {
  let posts: { url: string; body: unknown; answer: (r: Response) => void }[];
  let polled: (r: Response) => void;
  const titles = () => within(screen.getByRole("region", { name: "Planned" })).getAllByRole("link").map((a) => a.textContent);
  const answer = (i: number, r: Response) => act(async () => posts[i].answer(r));
  const two = () => data([job("a", "ready", { created_at: before(20) }), job("b", "ready", { created_at: before(10) }), job("c", "done"), job("d", "dead"), job("e", "cancelled"), job("f", "failed")]);

  beforeEach(() => {
    posts = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => new Promise<Response>((ok) => {
      if (init.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)), answer: ok });
      else polled = ok;
    })));
  });

  it("only open jobs can be dragged", () => {
    render(<KanbanPane initial={two()} />);
    expect(["a", "b", "c", "d", "e", "f"].map((id) => cardOf(`Job ${id}`)?.getAttribute("draggable") ?? null)).toEqual(["true", "true", null, null, null, null]);
  });

  it("shows the new place at once, says it, and keeps the focus on the card's link", async () => {
    render(<KanbanPane initial={two()} />);
    screen.getByRole("link", { name: "Job b" }).focus();
    await dragTo("Job b", 0);
    expect(titles()).toEqual(["Job b", "Job a"]);
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Job b" }));
    expect(screen.getByRole("status").textContent).toBe("Priority of Job b is now P0.");
    expect(posts.map((p) => [p.url, p.body])).toEqual([["/api/ops/jobs/b/priority", { priority: 0 }]]);
    await answer(0, Response.json({ id: "b", priority: 0 }));
    expect(titles()).toEqual(["Job b", "Job a"]);
  });

  it("a refused change goes back and says why, with a way to reload the board", async () => {
    render(<KanbanPane initial={two()} />);
    await dragTo("Job b", 0);
    await answer(0, Response.json({ error: "bad_state" }, { status: 409 }));
    expect(titles()).toEqual(["Job a", "Job b"]);
    expect(screen.getByRole("alert").textContent).toContain("Job b changed in the meantime, so it stays P2.");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Reload the board" }));
    await act(async () => polled(Response.json(data([job("b", "done")]))));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(cardOf("Job b")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })); // the button is gone
  });

  it("a poll does not take a refusal away before it is read", async () => {
    vi.useFakeTimers();
    render(<KanbanPane initial={two()} />);
    await dragTo("Job b", 0);
    await answer(0, Response.json({ error: "bad_state" }, { status: 409 }));
    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(screen.getByRole("alert").textContent).toContain("so it stays P2.");
  });

  it("a poll that started before a change, or answers during one, does not overwrite it", async () => {
    vi.useFakeTimers();
    render(<KanbanPane initial={two()} />);
    await act(async () => vi.advanceTimersByTime(30_000));
    await dragTo("Job b", 0);
    await answer(0, Response.json({}));
    await act(async () => polled(Response.json(two())));
    expect(titles()).toEqual(["Job b", "Job a"]);

    await dragTo("Job b", 1);
    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(titles()).toEqual(["Job b", "Job a"]);
    await answer(1, Response.json({}));

    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => polled(Response.json(two())));
    expect(titles()).toEqual(["Job a", "Job b"]);
  });

  it("drag targets show in the card's own column only, name its priority now, and a drop sets the new one", async () => {
    render(<KanbanPane initial={two()} />);
    const inColumn = (column: string) => targets(screen.getByRole("region", { name: column })).length;
    const card = cardOf("Job b")!;
    fireEvent.dragStart(card, { dataTransfer });
    await settle();
    expect([inColumn("Planned"), inColumn("Done")]).toEqual([4, 0]);
    expect([...targets()].map((t) => t.textContent)).toEqual(["P0", "P1", "P2now", "P3"]);
    expect(fireEvent.dragOver(screen.getByRole("region", { name: "Done" }), { dataTransfer })).toBe(true); // not taken: the browser refuses the drop
    expect(fireEvent.dragOver(targets()[1], { dataTransfer })).toBe(false);
    fireEvent.drop(targets()[1], { dataTransfer });
    fireEvent.dragEnd(card, { dataTransfer });
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }]);
    expect(inColumn("Planned")).toBe(0);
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
  const card = () => screen.getByRole("link", { name: "Job a" }).closest("li")!;
  const draggable = () => cardOf("Job a")!.getAttribute("draggable");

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
    answers = [async () => Response.json(data([job("a", "awaiting_approval")]))];
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    await tick(0);
    expect(card().textContent).toContain("Needs your approval");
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
    expect(draggable()).toBe("true");
    expect(document.querySelectorAll("[data-drop-priority]")).toHaveLength(0);
  });

  it("offline: keeps the cards, says when they were read, stops priority changes, and recovers at once", async () => {
    render(<KanbanPane initial={data([job("a", "ready")])} />);
    await network(false);
    expect(screen.getByRole("alert").textContent).toMatch(/You are offline\..*as read Dec 28, 7:00 AM/);
    expect(draggable()).toBe("false");
    answers = [async () => Response.json(data([job("a", "awaiting_approval")]))];
    await network(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(draggable()).toBe("true");
    expect(card().textContent).toContain("Needs your approval");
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
    expect(draggable()).toBe("false");
    await tick(60_000);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(draggable()).toBe("true");
  });
});

describe("fast fixes", () => {
  beforeEach(() => { vi.stubGlobal("fetch", () => new Promise(() => {})); });
  const show = (fast_fixes?: FastFix[]) => {
    const d = data([job("a", "ready")]);
    render(<KanbanPane initial={{ ...d, board: { ...d.board, fast_fixes } }} />);
    const button = screen.queryByRole("button", { name: /^Fast fixes/ });
    if (button) fireEvent.click(button);
    return screen.queryByRole("region", { name: "Fast fixes" });
  };

  it("lists the reason, the state and only the PRs there are", () => {
    const box = within(show([fastFix(), fastFix({ id: "ff2", reason: "Undo me", state: "undone", permanent_pr: "https://github.com/acme/api/pull/32", undo_pr: "https://github.com/acme/api/pull/33" })])!);
    const [one, two] = box.getAllByRole("listitem");
    expect(one.textContent).toContain("CI needs the new Node image");
    expect(one.textContent).toContain("Merged, waits for the permanent fix");
    expect(within(one).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://github.com/acme/api/pull/31"]);
    expect(two.textContent).toContain("Undone");
    expect(within(two).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([31, 32, 33].map((n) => `https://github.com/acme/api/pull/${n}`));
    expect(within(two).getByRole("link", { name: "Permanent PR #32 of Undo me" })).toBeTruthy();
  });

  it("links only to web addresses", () => {
    expect(within(show([fastFix({ fast_pr: "javascript:alert(1)" })])!).queryAllByRole("link")).toEqual([]);
  });

  it("shows nothing with none, or from an older hub", () => {
    expect(show([])).toBeNull();
    cleanup();
    expect(show()).toBeNull();
  });
});

describe("the project's controls above the board", () => {
  const PROJECT = { label: "ongoing", state: "active", kind: "coding" } as const;
  let sent: { url: string; method: string; body: unknown }[];
  let answer: () => Response;
  let asked: string[];
  let yes: boolean;
  beforeEach(() => {
    sent = [];
    asked = [];
    yes = true;
    answer = () => Response.json({});
    router.push.mockClear();
    router.refresh.mockClear();
    vi.stubGlobal("confirm", (text: string) => (asked.push(text), yes));
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (!init?.method) return new Promise(() => {}); // the board's own reads
      sent.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
      return Promise.resolve(answer());
    });
  });
  const board = (project: React.ComponentProps<typeof KanbanPane>["project"] = PROJECT, info = overview()) =>
    render(<KanbanPane initial={data([job("a", "ready")], info)} project={project} />);
  const close = () => screen.queryByRole("button", { name: "Close project" });
  const tag = () => screen.queryByRole("combobox", { name: "Label of Billing" }) as HTMLSelectElement | null;
  const press = async () => { await act(async () => { fireEvent.click(close()!); }); };

  it("shows the current tag, a link to the project's page and Close project", () => {
    board();
    expect(tag()!.value).toBe("ongoing");
    expect(screen.getByRole("link", { name: "Project page" }).getAttribute("href")).toBe("/ops/work-mode/project/p1");
    expect(close()).toBeTruthy();
  });

  it("sends a changed tag as the Projects page does, and shows the new one when the page reads again", async () => {
    const view = board();
    await act(async () => { fireEvent.change(tag()!, { target: { value: "done" } }); });
    expect(sent).toEqual([{ url: "/api/ops/projects/p1", method: "PATCH", body: { label: "done" } }]);
    expect(router.refresh).toHaveBeenCalled();
    view.rerender(<KanbanPane initial={data([job("a", "ready")])} project={{ ...PROJECT, label: "waiting on bank" }} />);
    expect(tag()!.value).toBe("waiting on bank");
  });

  it("a standing board has none of the three", () => {
    render(<KanbanPane initial={data([job("a", "ready", { lane: "hub" })], GENERAL)} />);
    expect(tag()).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Label of/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Project page" })).toBeNull();
    expect(close()).toBeNull();
  });

  it("without the project read the board still shows, with the link only", () => {
    board(null);
    expect(screen.getByRole("link", { name: "Job a" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Project page" })).toBeTruthy();
    expect(tag()).toBeNull();
    expect(close()).toBeNull();
  });

  it("offers no Close for an archived project or a workspace, as the project page offers no Archive", () => {
    board({ ...PROJECT, state: "archived" });
    expect(close()).toBeNull();
    cleanup();
    board({ ...PROJECT, kind: "workspace" });
    expect(close()).toBeNull();
    expect(tag()).toBeTruthy();
  });

  it.each([
    [0, "It has no open jobs."],
    [1, "Its 1 open job is not stopped: a running or approved one goes on, and one waiting for approval needs your own yes."],
    [2, "Its 2 open jobs are not stopped: running and approved ones go on, and ones waiting for approval need your own yes."],
  ])("asks first, naming the project and what happens to %i open jobs; Cancel sends nothing", async (open, jobs) => {
    yes = false;
    board(PROJECT, overview({ progress: { open, running: 0, done: 0, total: open } }));
    await press();
    expect(asked).toEqual([`Close "Billing"? No new sections start and its schedules end. ${jobs}`]);
    expect(sent).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("closes on yes and goes to the project's page", async () => {
    board();
    await press();
    expect(sent).toEqual([{ url: "/api/ops/projects/p1/state", method: "POST", body: { state: "archived" } }]);
    expect(router.push).toHaveBeenCalledWith("/ops/work-mode/project/p1?closed=1");
  });

  it("shows the hub's reason on a refusal and stays on the board", async () => {
    answer = () => Response.json({ error: "bad_state", detail: "the project is no longer active" }, { status: 409 });
    board();
    await press();
    expect(screen.getByRole("alert").textContent).toContain("The project was not closed.");
    expect(screen.getByRole("alert").textContent).toContain("The hub refused this: the project is no longer active");
    expect(router.push).not.toHaveBeenCalled();
    expect(close()).toHaveProperty("disabled", false);
  });
});
