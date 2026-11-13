// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StreakWidget } from "@/components/streak/streak-widget";
import { freezeUsedThisWeek } from "@/components/streak/week";
import { TodoView } from "@/components/todo/todo-view";
import { didStreakIncrease, formatStreakLabel, milestoneBadges } from "@/components/streak/helpers";
import {
  applyOptimisticDone,
  buildGroups,
  doneCount,
  isPriorityTodo,
  remainingCount,
  safeHttpUrl,
} from "@/components/todo/helpers";
import type { TodayView, TodoRow } from "@/lib/todos";

const todo = (o: Partial<TodoRow> = {}): TodoRow => ({
  id: "t", user_id: "u", session_id: null, goal_id: null, title: "T", done_at: null,
  due: null, carried_from: null, explainer: null, link_url: null, priority: null, source: "manual", due_at: null, ...o,
});

describe("streak helpers", () => {
  it("milestoneBadges", () => {
    expect(milestoneBadges(0)).toEqual({ earned: [], current: null });
    expect(milestoneBadges(3)).toEqual({ earned: [3], current: 3 });
    expect(milestoneBadges(8)).toEqual({ earned: [3, 7], current: 7 });
    expect(milestoneBadges(30)).toEqual({ earned: [3, 7, 30], current: 30 });
  });
  it("didStreakIncrease", () => {
    expect(didStreakIncrease(1, 2)).toBe(true);
    expect(didStreakIncrease(2, 2)).toBe(false);
    expect(didStreakIncrease(3, 0)).toBe(false);
  });
  it("formatStreakLabel", () => {
    expect(formatStreakLabel(1)).toBe("1 day streak");
    expect(formatStreakLabel(5)).toBe("5 day streak");
  });
});

describe("todo helpers", () => {
  const view: TodayView = {
    today: "2026-01-15",
    groups: [
      { key: "empty", title: "Empty", session: { id: "empty", title: "Empty", start: "2026-01-15T16:00:00Z", end: "2026-01-15T17:00:00Z" }, todos: [] },
      { key: "s1", title: "Study", session: { id: "s1", title: "Study", start: "2026-01-15T14:00:00Z", end: "2026-01-15T15:00:00Z" }, todos: [todo({ id: "a", done_at: "x" }), todo({ id: "b" })] },
      { key: "due-2026-01-15", title: "Due Jan 15", session: null, todos: [todo({ id: "c1" })] },
      { key: "no-due", title: "No due date", session: null, todos: [todo({ id: "u1" })] },
    ],
  };
  it("AC-3.2 buildGroups keeps empty session groups and server order (sessions, due, no-due)", () => {
    const g = buildGroups(view);
    expect(g.map((x) => x.key)).toEqual(["empty", "s1", "due-2026-01-15", "no-due"]);
    expect(g[1].timeRange).toBe("9:00 AM - 10:00 AM");
    expect(g[2].timeRange).toBeNull();
  });
  it("isPriorityTodo", () => {
    expect(isPriorityTodo(todo())).toBe(false);
    expect(isPriorityTodo(todo({ priority: 1 }))).toBe(false);
    expect(isPriorityTodo(todo({ priority: 2 }))).toBe(true);
    expect(isPriorityTodo(todo({ explainer: "why" }))).toBe(true);
    expect(isPriorityTodo(todo({ link_url: "https://a.b" }))).toBe(true);
  });
  it("safeHttpUrl", () => {
    expect(safeHttpUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(safeHttpUrl("http://example.com/")).toBe("http://example.com/");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("nonsense")).toBeNull();
    expect(safeHttpUrl("https://user:pw@example.com/")).toBeNull();
    expect(safeHttpUrl("https://user@example.com/")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
  it("applyOptimisticDone and counts", () => {
    const g = buildGroups(view);
    expect([doneCount(g), remainingCount(g)]).toEqual([1, 3]);
    const g2 = applyOptimisticDone(g, "b", true);
    expect([doneCount(g2), remainingCount(g2)]).toEqual([2, 2]);
    expect(doneCount(g)).toBe(1);
    expect(doneCount(applyOptimisticDone(g2, "a", false))).toBe(1);
  });
});

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
});

const jsonRes = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

const sample = () =>
  buildGroups({
    today: "2026-01-15",
    groups: [
      { key: "s1", title: "Study", session: { id: "s1", title: "Study", start: "2026-01-15T14:00:00Z", end: "2026-01-15T15:00:00Z" },
        todos: [todo({ id: "a", title: "Read ch1" }), todo({ id: "p", title: "Submit form", priority: 3, explainer: "Due <b>today</b>", link_url: "https://example.com/f" })] },
      { key: "due-2026-01-15", title: "Due Jan 15", session: null, todos: [todo({ id: "c", title: "Old thing", carried_from: "x" })] },
      { key: "no-due", title: "No due date", session: null, todos: [todo({ id: "u", title: "Loose" })] },
    ],
  });
const view = (streak = { current: 2, best: 4, freezeUsed: false }) =>
  render(<TodoView initialGroups={sample()} streak={streak} goalStreaks={[{ goal_id: "g", title: "Read", current: 2 }]} />);

describe("AC-5.1 groups render", () => {
  it("shows session header with ET range, carried badge, unscheduled group and goal chip", () => {
    view();
    expect(screen.getByText("Study")).toBeTruthy();
    expect(screen.getByText("9:00 AM - 10:00 AM")).toBeTruthy();
    expect(screen.getByText("No due date")).toBeTruthy();
    expect(screen.getByText("Carried over", { selector: "span" })).toBeTruthy();
    expect(screen.getByLabelText("Goal streaks").textContent).toContain("Read");
  });

  it("AC-3.3 spacing: gap-6 between groups, gap-3 between items", () => {
    view();
    expect(screen.getByTestId("todo-groups").className).toContain("gap-6");
    for (const ul of screen.getAllByTestId("todo-items")) expect(ul.className).toContain("gap-3");
  });

  it("renders the session actions slot", () => {
    render(<TodoView initialGroups={sample()} streak={{ current: 0, best: 0, freezeUsed: false }} goalStreaks={[]} renderSessionActions={() => <button>Accept</button>} />);
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("checks off optimistically via PATCH and updates streak with a pop", async () => {
    let resolve!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (resolve = r)));
    vi.stubGlobal("fetch", fetchMock);
    view();
    expect(screen.getByTestId("todo-progress").textContent).toContain("0 of 4");
    fireEvent.click(screen.getByRole("checkbox", { name: /Read ch1/ }));
    expect(screen.getByTestId("todo-progress").textContent).toContain("1 of 4");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/todos/a");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ done: true });
    resolve(new Response(JSON.stringify({ todo: { ...todo({ id: "a" }), done_at: "2026-01-15T15:00:00Z" }, streak: { current: 3, best: 4 } })));
    await waitFor(() => expect(screen.getByTestId("streak-count").textContent).toBe("3"));
    expect(screen.getByRole("img", { name: "3 day streak" })).toBeTruthy();
    expect(screen.getByText(/3-day milestone/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("rolls back on failure", async () => {
    vi.stubGlobal("fetch", vi.fn(() => jsonRes({ error: "x" }, 500)));
    view();
    fireEvent.click(screen.getByRole("checkbox", { name: /Read ch1/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not update"));
    expect(screen.getByTestId("todo-progress").textContent).toContain("0 of 4");
    expect(screen.getByRole("checkbox", { name: /Read ch1/ }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("AC-3.2 / AC-3.4 empty states", () => {
  const empty = { current: 0, best: 0, freezeUsed: false };
  it("AC-3.2 empty session group renders with an Add a to-do control; empty carried omitted", () => {
    const g = buildGroups({
      today: "2026-01-15",
      groups: [
        { key: "s0", title: "Gym", session: { id: "s0", title: "Gym", start: "2026-01-15T14:00:00Z", end: "2026-01-15T15:00:00Z" }, todos: [] },
        { key: "due-2026-01-14", title: "Due Jan 14", session: null, todos: [] },
      ],
    });
    render(<TodoView initialGroups={g} streak={empty} goalStreaks={[]} />);
    const sec = screen.getByRole("region", { name: "Gym" });
    expect(within(sec).getByRole("button", { name: "Add a to-do" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Due Jan 14" })).toBeNull();
  });
  it("AC-3.4 no groups: empty state has Run planner now and Add a to-do buttons", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<TodoView initialGroups={[]} streak={empty} goalStreaks={[]} />);
    expect(screen.getByRole("button", { name: "Run planner now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a to-do" })).toBeTruthy();
  });
});

describe("AC-5.3 streak widget", () => {
  const w = (count: number, freezeUsed = false) =>
    render(<StreakWidget count={count} best={count} freezeUsed={freezeUsed} goalStreaks={[]} celebrate={0} />);
  it("shows milestone badges and the labelled flame", () => {
    w(8);
    expect(screen.getByRole("img", { name: "8 day streak" })).toBeTruthy();
    expect(screen.getByText("3-day milestone")).toBeTruthy();
    expect(screen.getByText(/7-day milestone/)).toBeTruthy();
    expect(screen.queryByText("30-day milestone")).toBeNull();
    expect(screen.queryByText("Freeze used")).toBeNull();
  });
  it("shows no badge under 3 and a freeze indicator", () => {
    w(2, true);
    expect(screen.queryByText(/-day milestone/)).toBeNull();
    expect(screen.getByText("Freeze used")).toBeTruthy();
  });
  it("freezeUsedThisWeek compares to the Monday of today", () => {
    expect(freezeUsedThisWeek("2026-01-12", "2026-01-15")).toBe(true);
    expect(freezeUsedThisWeek("2026-01-05", "2026-01-15")).toBe(false);
    expect(freezeUsedThisWeek(null, "2026-01-15")).toBe(false);
  });
});

describe("AC-5.4 expandable card", () => {
  it("toggles aria-expanded, shows text explainer and safe link", () => {
    view();
    const btn = screen.getByRole("button", { name: /Submit form/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Due <b>today</b>")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Due <b>today</b>")).toBeTruthy();
    const a = screen.getByRole("link", { name: /Open task/ });
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
  });
  it("omits the link for unsafe urls", () => {
    const g = buildGroups({ today: "d", groups: [{ key: "no-due", title: "No due date", session: null, todos: [todo({ id: "z", title: "Bad", explainer: "e", link_url: "javascript:alert(1)" })] }] });
    render(<TodoView initialGroups={g} streak={{ current: 0, best: 0, freezeUsed: false }} goalStreaks={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Bad/ }));
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("AC-5.5 quick add", () => {
  it("rejects an empty title inline without fetching", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    view();
    fireEvent.click(screen.getByRole("button", { name: /Add$/ }));
    expect(screen.getByRole("alert").textContent).toContain("Enter a title");
    expect(f).not.toHaveBeenCalled();
  });
  it("POSTs and shows the new to-do", async () => {
    const f = vi.fn(() => jsonRes(todo({ id: "n", title: "Brand new" }), 201));
    vi.stubGlobal("fetch", f);
    view();
    fireEvent.change(screen.getByLabelText("New to-do title"), { target: { value: " Brand new " } });
    fireEvent.click(screen.getByRole("button", { name: /Add$/ }));
    await waitFor(() => expect(screen.getByText("Brand new")).toBeTruthy());
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/todos");
    expect(JSON.parse(init.body as string)).toEqual({ title: "Brand new" });
  });
});

describe("AC-5.2 streak pop", () => {
  const w = (count: number, celebrate: number) =>
    render(<StreakWidget count={count} best={count} freezeUsed={false} goalStreaks={[]} celebrate={celebrate} />);
  const flame = () => screen.getByRole("img", { name: /day streak/ });
  it("applies the pop class when the streak increased, not otherwise", () => {
    w(3, 1);
    expect(flame().getAttribute("class")).toMatch(/pop/);
    cleanup();
    w(2, 0);
    expect(flame().getAttribute("class") ?? "").not.toMatch(/pop/);
  });
  it("does not pop on decrease or unchanged streak in the view", async () => {
    vi.stubGlobal("fetch", vi.fn(() => jsonRes({ streak: { current: 2, best: 4 } })));
    view();
    fireEvent.click(screen.getByRole("checkbox", { name: /Read ch1/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByRole("img", { name: "2 day streak" }).getAttribute("class") ?? "").not.toMatch(/pop/);
  });
  it("pops in the view when the PATCH raises the streak", async () => {
    vi.stubGlobal("fetch", vi.fn(() => jsonRes({ streak: { current: 3, best: 4 } })));
    view();
    fireEvent.click(screen.getByRole("checkbox", { name: /Read ch1/ }));
    await waitFor(() => expect(screen.getByRole("img", { name: "3 day streak" }).getAttribute("class")).toMatch(/pop/));
  });
  it("css has a prefers-reduced-motion rule", () => {
    const css = readFileSync("src/components/streak/streak.module.css", "utf8");
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).not.toMatch(/drop-shadow/);
  });
});

describe("AC-5.1 toggle robustness", () => {
  it("ignores a second toggle while a PATCH is in flight", () => {
    const f = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", f);
    view();
    const cb = screen.getByRole("checkbox", { name: /Read ch1/ });
    fireEvent.click(cb);
    fireEvent.click(cb);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("keeps optimistic state when a committed PATCH has a bad body", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("not json", { status: 200 }))));
    view();
    fireEvent.click(screen.getByRole("checkbox", { name: /Read ch1/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Read ch1/ }).getAttribute("aria-checked")).toBe("true");
  });
});
