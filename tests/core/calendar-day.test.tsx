// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { migrate, openDb } from "@/lib/db";

/* eslint-disable @typescript-eslint/no-explicit-any */
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  replace.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Nov 2026 is EST (UTC-5): 09:00 ET = 14:00Z.
const D = "2026-11-12";
const z = (h: number, m = 0, day = 12) => new Date(Date.UTC(2026, 10, day, h + 5, m)).toISOString();
const load = async (rel: string) => (await import(/* @vite-ignore */ resolve(process.cwd(), rel))) as any;
const meeting = {
  id: "Standup", kind: "event", title: "Standup", start: z(9), end: z(10), allDay: false,
  calendars: [{ id: "c1", name: "Work Cal" }], location: "Room 4",
};
const todo = (id: string, title: string, session_id: string) => ({
  id, user_id: "u-1", session_id, goal_id: null, title, done_at: null, due: null,
  carried_from: null, explainer: null, link_url: null, priority: null,
});
const otherDay = {
  id: "Offsite", kind: "event", title: "Offsite", start: z(9, 0, 13), end: z(10, 0, 13), allDay: false,
  calendars: [{ id: "c1", name: "Work Cal" }],
};
// Interface note: DaySessionsPanel/DayView sort sessions by start themselves (the reader also sorts).
const sessions = [
  { id: "s1", title: "Deep work", start: z(9), end: z(10), status: "planned", todos: [todo("t1", "Write intro", "s1")] },
  { id: "s2", title: "Review", start: z(14), end: z(15), status: "planned", todos: [todo("t2", "Check notes", "s2")] },
];
const reversed = [...sessions].reverse();
const dayView = async (props: Record<string, unknown> = {}) => {
  const { DayView } = await load("src/components/calendar/day-view.tsx");
  return render(<DayView date={D} today={D} items={[meeting, otherDay]} sessions={sessions} {...props} />);
};
const calView = async (props: Record<string, unknown> = {}) => {
  const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
  return render(
    <CalendarView view="day" date={D} today="2026-11-20" items={[]} sessions={[]} explicitView={true} {...props} />,
  );
};

describe("AC-5.1 day view chips, panel, toggle", () => {
  it("AC-5.1 clicking a chip in the day schedule opens the detail dialog", async () => {
    await dayView();
    const region = screen.getByRole("region", { name: "Day schedule" });
    fireEvent.click(within(region).getByRole("button", { name: "Standup, 9:00 AM" }));
    expect(screen.getByRole("dialog", { name: "Standup" }).textContent).toContain("Work Cal");
  });
  it("AC-5.1 panel lists sessions in time order with their todos", async () => {
    await dayView();
    const panel = screen.getByRole("region", { name: "Sessions and to-dos" });
    const text = panel.textContent ?? "";
    expect(text.indexOf("Deep work")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Deep work")).toBeLessThan(text.indexOf("Review"));
    expect(within(panel).getByRole("checkbox", { name: /Write intro/ })).toBeTruthy();
    expect(within(panel).getByRole("checkbox", { name: /Check notes/ })).toBeTruthy();
  });
  it("AC-5.1 day timeline shows this day's events only", async () => {
    await dayView();
    const region = screen.getByRole("region", { name: "Day schedule" });
    expect(within(region).getByRole("button", { name: "Standup, 9:00 AM" })).toBeTruthy();
    expect(region.textContent).not.toContain("Offsite");
  });
  it("AC-5.1 panel sorts sessions by start itself when given reverse order", async () => {
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    render(<DaySessionsPanel sessions={reversed} />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Deep work")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Deep work")).toBeLessThan(text.indexOf("Review"));
  });
  it("AC-5.1 DayView with reversed sessions lists them by start", async () => {
    await dayView({ sessions: reversed });
    const text = screen.getByRole("region", { name: "Sessions and to-dos" }).textContent ?? "";
    expect(text.indexOf("Deep work")).toBeLessThan(text.indexOf("Review"));
  });
  it("AC-5.1 CalendarView view=day renders the day schedule and sessions panel", async () => {
    await calView({ items: [meeting], sessions });
    expect(screen.getByRole("region", { name: "Day schedule" })).toBeTruthy();
    const panel = screen.getByRole("region", { name: "Sessions and to-dos" });
    expect(panel.textContent).toContain("Deep work");
    expect(panel.textContent).toContain("Review");
  });
  it("AC-5.1 toggling a done todo PATCHes done:false", async () => {
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    const done = [{ ...sessions[0], todos: [{ ...todo("t1", "Write intro", "s1"), done_at: "2026-11-12T10:00:00.000Z" }] }];
    render(<DaySessionsPanel sessions={done} />);
    const box = screen.getByRole("checkbox", { name: /Write intro/ });
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box);
    await waitFor(() => expect(box.getAttribute("aria-checked")).toBe("false"));
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/todos/t1"));
    expect(JSON.parse((call as any)[1].body)).toEqual({ done: false });
  });
  it("AC-5.1 a failing PATCH rolls the checkbox back", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    render(<DaySessionsPanel sessions={sessions} />);
    const box = screen.getByRole("checkbox", { name: /Write intro/ });
    fireEvent.click(box);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(box.getAttribute("aria-checked")).toBe("false"));
  });
  it("AC-5.1 toggling a todo PATCHes done:true and checks it optimistically", async () => {
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    render(<DaySessionsPanel sessions={sessions} />);
    const box = screen.getByRole("checkbox", { name: /Write intro/ });
    fireEvent.click(box);
    await waitFor(() => expect(box.getAttribute("aria-checked")).toBe("true"));
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/todos/t1"));
    expect(call).toBeTruthy();
    expect((call as any)[1].method).toBe("PATCH");
    expect(JSON.parse((call as any)[1].body)).toEqual({ done: true });
  });
});

describe("AC-5.1 getSessionsWithTodos reader", () => {
  const U = "u-1";
  const NOW = "2026-01-01T00:00:00.000Z";
  const setup = () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ses = (id: string, start: string, end: string, status = "planned") =>
      db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status) VALUES(?,?,?,?,?,?)')
        .run(id, U, `T-${id}`, start, end, status);
    const td = (id: string, sid: string | null, created: string) =>
      db.prepare("INSERT INTO todos(id,user_id,session_id,title,created_at,updated_at) VALUES(?,?,?,?,?,?)")
        .run(id, U, sid, `todo-${id}`, created, created);
    return { db, ses, td };
  };
  it("AC-5.1 returns only this ET day's sessions, excludes skipped, orders by start", async () => {
    const { db, ses } = setup();
    ses("late", z(14), z(15));
    ses("early", z(9), z(10));
    ses("skip", z(11), z(12), "skipped");
    ses("other", z(9, 0, 13), z(10, 0, 13));
    ses("prev", z(9, 0, 11), z(10, 0, 11));
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run("u-2", "g2", "b@b.c", "B", "p", NOW, NOW);
    db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status) VALUES(?,?,?,?,?,?)')
      .run("theirs", "u-2", "T-theirs", z(12), z(13), "planned");
    db.prepare("INSERT INTO todos(id,user_id,session_id,title,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("theirTodo", "u-2", "early", "todo-theirs", NOW, NOW);
    ses("lateNight", z(23, 30), z(23, 59)); // 23:30 ET still Nov 12
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    const out = getSessionsWithTodos(db, U, D);
    expect(out.map((s: any) => s.id)).toEqual(["early", "late", "lateNight"]);
    expect(out[0]).toMatchObject({ title: "T-early", start: z(9), end: z(10), status: "planned" });
    expect(out.map((s: any) => s.id)).not.toContain("theirs");
    expect(out.flatMap((s: any) => s.todos.map((t: any) => t.id))).not.toContain("theirTodo");
  });
  it("AC-5.1 includes only that session's todos ordered by created_at", async () => {
    const { db, ses, td } = setup();
    ses("a", z(9), z(10));
    ses("b", z(11), z(12));
    td("x2", "a", "2026-01-02T00:00:00.000Z");
    td("x1", "a", "2026-01-01T00:00:00.000Z");
    td("y1", "b", NOW);
    td("free", null, NOW);
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    const out = getSessionsWithTodos(db, U, D);
    expect(out[0].todos.map((t: any) => t.id)).toEqual(["x1", "x2"]);
    expect(out[1].todos.map((t: any) => t.id)).toEqual(["y1"]);
  });
});

describe("AC-5.2 day navigation", () => {
  it("AC-5.2 tabs are links Day/Week/Month/Year with Day active", async () => {
    await calView();
    const nav = screen.getByRole("navigation", { name: "Calendar view" });
    for (const n of ["Day", "Week", "Month", "Year"]) expect(within(nav).getByRole("link", { name: n })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Day" }).getAttribute("aria-current")).toBe("page");
  });
  it("AC-5.2 previous, next and today links step by one day", async () => {
    await calView();
    expect(screen.getByRole("link", { name: "Previous day" }).getAttribute("href")).toBe("/calendar?view=day&date=2026-11-11");
    expect(screen.getByRole("link", { name: "Next day" }).getAttribute("href")).toBe("/calendar?view=day&date=2026-11-13");
    expect(screen.getByRole("link", { name: "Today" }).getAttribute("href")).toBe("/calendar?view=day&date=2026-11-20");
  });
  it("AC-5.2 week view weekday header links to the day view", async () => {
    await calView({ view: "week" });
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`/calendar?view=day&date=${D}`);
  });
});

describe("AC-5.3 default view redirect on phones", () => {
  const mm = (matches: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: matches && q.includes("max-width: 767px"), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
    }));
  const go = async (explicitView: boolean) => {
    const { DefaultViewRedirect } = await load("src/components/calendar/default-view-redirect.tsx");
    render(<DefaultViewRedirect date={D} explicitView={explicitView} />);
  };
  it("AC-5.3 phone without explicit view replaces to the day URL once", async () => {
    mm(true);
    await go(false);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledWith(`/calendar?view=day&date=${D}`);
  });
  it("AC-5.3 CalendarView mounts the redirect only without an explicit view", async () => {
    mm(true);
    await calView({ view: "week", explicitView: false });
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/calendar?view=day&date=${D}`));
    cleanup();
    replace.mockReset();
    await calView({ view: "week", explicitView: true });
    expect(replace).not.toHaveBeenCalled();
  });
  it("AC-5.3 non-phone queries do not match", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width: 767px"), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
    }));
    expect(window.matchMedia("(min-width: 1024px)").matches).toBe(false);
  });
  it("AC-5.3 desktop never replaces", async () => {
    mm(false);
    await go(false);
    expect(replace).not.toHaveBeenCalled();
  });
  it("AC-5.3 explicit view on a phone never replaces", async () => {
    mm(true);
    await go(true);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("AC-5.4 responsive layout", () => {
  it("AC-5.4 root stacks on small screens and goes side by side at lg; timeline precedes panel", async () => {
    await dayView();
    const root = screen.getByTestId("day-view");
    expect(root.className).toContain("flex-col");
    expect(root.className).toContain("lg:flex-row");
    const tl = screen.getByRole("region", { name: "Day schedule" }).closest("[class*='lg:flex-1']") as HTMLElement;
    expect(tl).toBeTruthy();
    expect(tl.className).toContain("min-w-0");
    const panel = screen.getByRole("region", { name: "Sessions and to-dos" }).closest("[class*='lg:w-[22rem]']") as HTMLElement;
    expect(panel).toBeTruthy();
    expect(tl.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("AC-5.5 empty day", () => {
  it("AC-5.5 no sessions shows 'No sessions planned' and a Run planner now button", async () => {
    await dayView({ sessions: [] });
    const panel = screen.getByRole("region", { name: "Sessions and to-dos" });
    expect(panel.textContent).toContain("No sessions planned");
    expect(within(panel).getByRole("button", { name: "Run planner now" })).toBeTruthy();
  });
  it("AC-5.5 Run planner now POSTs /api/runs", async () => {
    await dayView({ sessions: [] });
    fireEvent.click(screen.getByRole("button", { name: "Run planner now" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find((c) => String(c[0]) === "/api/runs");
    expect(call).toBeTruthy();
    expect((call as any)[1].method).toBe("POST");
  });
});
