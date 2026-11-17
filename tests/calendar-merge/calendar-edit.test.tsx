// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CalendarView } from "@/components/calendar/calendar-view";
import type { CalItem, CalView } from "@/components/calendar/layout";
import { getDb, migrate } from "@/lib/db";
import { addUser } from "../fixtures/judgment/week";

// Calendar merge step 8: editable calendar. Hour height is 56px in jsdom, so 14px = 15 min.
const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: h.refresh, prefetch: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: "new1" }), { status: 200, headers: { "content-type": "application/json" } }));
  h.refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Nov 2026 is EST (UTC-5).
const z = (d: number, hr: number, min = 0) => new Date(Date.UTC(2026, 10, d, hr + 5, min)).toISOString();
const MIN = 60_000;
const items: CalItem[] = [
  { id: "e1", kind: "event", title: "Standup", start: z(12, 9), end: z(12, 10), allDay: false },
  { id: "s1", kind: "session", title: "Focus block", start: z(12, 13), end: z(12, 15), allDay: false, status: "planned", locked: false, source: "agent" },
];

const renderView = (view: CalView = "day", extra: Partial<React.ComponentProps<typeof CalendarView>> = {}) =>
  render(<CalendarView view={view} date="2026-11-12" today="2026-11-12" items={items} sessions={[]} explicitView {...extra} />);

const calls = (method: string, urlPart: string) =>
  fetchMock.mock.calls.filter(([u, o]) => String(u).includes(urlPart) && (o?.method ?? "GET") === method);
const bodyOf = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

// Radix DropdownMenu opens on trigger pointerdown (button 0, no ctrl); the click covers a click-driven trigger.
const openMenu = async () => {
  const btn = screen.getByRole("button", { name: "Actions for Focus block" });
  btn.focus();
  fireEvent.pointerDown(btn, { button: 0, ctrlKey: false, pointerId: 1, pointerType: "mouse" });
  fireEvent.click(btn);
  await screen.findByRole("menu");
  return btn;
};

const drag = (el: HTMLElement, fromY: number, toY: number) => {
  fireEvent.pointerDown(el, { clientY: fromY, clientX: 10, pointerId: 1, button: 0 });
  fireEvent.pointerMove(el, { clientY: toY, clientX: 10, pointerId: 1 });
  fireEvent.pointerUp(el, { clientY: toY, clientX: 10, pointerId: 1 });
};

describe("AC-8.1 move a planner block", () => {
  it("AC-8.1 pointer drag sends PATCH with 15-min snapped start/end and locks the block", async () => {
    renderView();
    const block = screen.getByTestId("block-s1");
    expect(block.getAttribute("data-locked")).not.toBe("true");
    drag(block, 100, 128); // +28px = +30 min
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    expect(bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0])).toEqual({ start: z(12, 13, 30), end: z(12, 15, 30) });
    await waitFor(() => expect(screen.getByTestId("block-s1").getAttribute("data-locked")).toBe("true"));
    expect(within(screen.getByTestId("block-s1")).getByLabelText("Locked")).toBeTruthy();
  });

  it("AC-8.1 a drag that is not a multiple of 15 min snaps to the nearest 15 min", async () => {
    renderView();
    drag(screen.getByTestId("block-s1"), 100, 120); // +20px = ~21 min -> 15
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    const b = bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0]);
    expect(b).toEqual({ start: z(12, 13, 15), end: z(12, 15, 15) });
  });

  it("AC-8.1 ArrowDown on a focused block moves it +15 min", async () => {
    renderView();
    const block = screen.getByTestId("block-s1");
    expect(block.tabIndex).toBe(0);
    block.focus();
    fireEvent.keyDown(block, { key: "ArrowDown" });
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    expect(bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0])).toEqual({ start: z(12, 13, 15), end: z(12, 15, 15) });
    await waitFor(() => expect(screen.getByTestId("block-s1").getAttribute("data-locked")).toBe("true"));
  });

  it("AC-8.1 ArrowUp moves -15 min", async () => {
    renderView();
    const block = screen.getByTestId("block-s1");
    block.focus();
    fireEvent.keyDown(block, { key: "ArrowUp" });
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    expect(bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0])).toEqual({ start: z(12, 12, 45), end: z(12, 14, 45) });
  });

  it("AC-8.1 a locked block is shown as locked from the start", () => {
    const locked = items.map((i) => (i.id === "s1" ? { ...i, locked: true } : i));
    render(<CalendarView view="day" date="2026-11-12" today="2026-11-12" items={locked} sessions={[]} explicitView />);
    expect(screen.getByTestId("block-s1").getAttribute("data-locked")).toBe("true");
    expect(screen.getByLabelText("Locked")).toBeTruthy();
  });
});

describe("AC-8.2 resize and delete", () => {
  it("AC-8.2 dragging the bottom handle sends PATCH with the new end", async () => {
    renderView();
    drag(screen.getByTestId("resize-s1"), 200, 228); // +30 min
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    const b = bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0]);
    expect(b.end).toBe(z(12, 15, 30));
    expect(Date.parse(b.start)).toBe(Date.parse(z(12, 13)));
  });

  it("AC-8.2 Shift+ArrowDown resizes the end +15 min, Shift+ArrowUp -15 min", async () => {
    renderView();
    const block = screen.getByTestId("block-s1");
    block.focus();
    fireEvent.keyDown(block, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    expect(bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0]).end).toBe(z(12, 15, 15));
    fireEvent.keyDown(screen.getByTestId("block-s1"), { key: "ArrowUp", shiftKey: true });
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(2));
    // 15:15 - 15 min = 15:00 (or 14:45 if the first resize had not been applied yet)
    const end = bodyOf(calls("PATCH", "/api/planner/sessions/s1")[1]).end as string;
    expect([z(12, 15), z(12, 14, 45)]).toContain(end);
  });

  it("AC-8.2 the block menu Delete sends DELETE and removes the block", async () => {
    renderView();
    await openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(calls("DELETE", "/api/planner/sessions/s1")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("block-s1")).toBeNull());
  });
});

describe("AC-1 block actions menu", () => {
  it("AC-1.1 menu has exactly the Edit and Delete menuitems (no Move items)", async () => {
    renderView();
    await openMenu();
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent?.trim())).toEqual(["Edit", "Delete"]);
    expect(screen.queryByText(/Move 15 min/)).toBeNull();
  });

  it("AC-1.2 menu renders in a body portal, outside the block and the time grid", async () => {
    renderView();
    await openMenu();
    const menu = screen.getByRole("menu");
    expect(document.body.contains(menu)).toBe(true);
    expect(screen.getByTestId("block-s1").contains(menu)).toBe(false);
    expect(screen.getByTestId("day-col-2026-11-12").contains(menu)).toBe(false);
    expect(menu.closest("[data-testid^='block-']")).toBeNull();
  });

  it("AC-1.3 Escape closes the menu and returns focus to the Actions button", async () => {
    renderView();
    const btn = await openMenu();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(btn);
  });

  it("AC-1.4 Edit saves a new title and time via PATCH with title, start, end", async () => {
    renderView();
    await openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const title = (await screen.findByLabelText("Title")) as HTMLInputElement;
    expect(title.value).toBe("Focus block");
    expect((screen.getByLabelText("Start") as HTMLInputElement).value).toBe("2026-11-12T13:00");
    expect((screen.getByLabelText("End") as HTMLInputElement).value).toBe("2026-11-12T15:00");
    fireEvent.change(title, { target: { value: "Deep focus" } });
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2026-11-12T14:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2026-11-12T16:30" } });
    fireEvent.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(calls("PATCH", "/api/planner/sessions/s1")).toHaveLength(1));
    expect(bodyOf(calls("PATCH", "/api/planner/sessions/s1")[0])).toEqual({ title: "Deep focus", start: z(12, 14), end: z(12, 16, 30) });
  });

  it("AC-1.5 trigger and menu items carry coarse-pointer tap target classes", async () => {
    renderView();
    const btn = await openMenu();
    expect(btn.className).toContain("pointer-coarse:");
    const itemsEls = screen.getAllByRole("menuitem");
    expect(itemsEls).toHaveLength(2);
    for (const i of itemsEls) expect(i.className).toContain("pointer-coarse:min-h-11");
  });
});

describe("block menu focus return", () => {
  it("focus returns to the Actions button after the Edit dialog closes", async () => {
    renderView();
    const btn = await openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    await screen.findByLabelText("Title");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(btn));
  });
});

describe("AC-8.3 create a block", () => {
  it("AC-8.3 'New block' form POSTs to /api/planner/sessions then refreshes", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "New block" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Deep work" } });
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2026-11-12T16:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2026-11-12T17:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Create block" }));
    await waitFor(() => expect(calls("POST", "/api/planner/sessions")).toHaveLength(1));
    const b = bodyOf(calls("POST", "/api/planner/sessions")[0]);
    expect(b.title).toBe("Deep work");
    expect(Date.parse(b.start)).toBe(Date.parse(z(12, 16)));
    expect(Date.parse(b.end)).toBe(Date.parse(z(12, 17)));
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
  });

  it("AC-8.3 click-drag in an empty slot POSTs a block snapped to 15 min", async () => {
    renderView();
    const col = screen.getByTestId("day-col-2026-11-12");
    drag(col, 600, 656); // 60 min
    await waitFor(() => expect(calls("POST", "/api/planner/sessions")).toHaveLength(1));
    const b = bodyOf(calls("POST", "/api/planner/sessions")[0]);
    expect(Date.parse(b.end) - Date.parse(b.start)).toBe(60 * MIN);
    expect(Date.parse(b.start) % (15 * MIN)).toBe(0);
    expect(typeof b.title).toBe("string");
  });
});

describe("AC-8.4 imported events are not editable", () => {
  it("AC-8.4 an event has no block-, resize- or editable marker", () => {
    renderView();
    expect(screen.getByText("Standup")).toBeTruthy();
    expect(screen.queryByTestId("block-e1")).toBeNull();
    expect(screen.queryByTestId("resize-e1")).toBeNull();
    expect(document.querySelector("[data-editable]")).toBeNull();
  });

  it("AC-8.4 dragging an event sends no request", () => {
    renderView();
    const el = screen.getByText("Standup");
    drag(el, 100, 128);
    fireEvent.keyDown(el, { key: "ArrowDown" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-8.4 the planner block itself is editable (guards the test above)", () => {
    renderView();
    expect(screen.getByTestId("block-s1")).toBeTruthy();
    expect(screen.getByTestId("resize-s1")).toBeTruthy();
  });
});

describe("AC-8.5 notes are passive text", () => {
  const notes = [
    { ref: "event:e1", kind: "conflict", note: "Overlaps with Focus block" },
    { ref: "todo:t1", kind: "overflow", note: "Did not fit this week" },
  ];
  it("AC-8.5 an event note renders as plain text with no controls inside", () => {
    renderView("day", { notes });
    const n = screen.getByTestId("note-event:e1");
    expect(n.textContent).toContain("Overlaps with Focus block");
    expect(within(n).queryAllByRole("button")).toHaveLength(0);
    expect(within(n).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(n).queryAllByRole("radio")).toHaveLength(0);
    expect(n.querySelector("button,input,textarea,select,a")).toBeNull();
  });

  it("AC-8.5 a todo note renders as plain text", () => {
    const withTodo: CalItem[] = [...items, { id: "t1", kind: "event", title: "Write report", start: z(12, 16), end: z(12, 17), allDay: false }];
    renderView("day", { notes, items: withTodo });
    const n = screen.getByTestId("note-todo:t1");
    expect(n.textContent).toContain("Did not fit this week");
    expect(n.querySelector("button,input,textarea,select,a")).toBeNull();
  });
});

describe("AC-8.6 add goal", () => {
  it("AC-8.6 'Add goal' POSTs /api/goals, triggers a re-plan, then refreshes", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "Add goal" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Learn piano" } });
    fireEvent.change(screen.getByLabelText(/Weekly minutes/), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }));
    await waitFor(() => expect(calls("POST", "/api/goals")).toHaveLength(1));
    const b = bodyOf(calls("POST", "/api/goals")[0]);
    // The goals API requires `kind`; weekly minutes map to duration_min with a weekly frequency.
    expect(b).toMatchObject({ kind: "personal", title: "Learn piano", duration_min: 90, frequency: "weekly" });
    // Re-plan goes through the existing manual run endpoint.
    await waitFor(() => expect(calls("POST", "/api/runs")).toHaveLength(1));
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
  });

  it("AC-8.6 weekly minutes are optional", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "Add goal" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Read" } });
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }));
    await waitFor(() => expect(calls("POST", "/api/goals")).toHaveLength(1));
    const b = bodyOf(calls("POST", "/api/goals")[0]);
    expect(b.title).toBe("Read");
    expect(b.duration_min ?? null).toBeNull();
  });
});

describe("AC-8.7 first plan", () => {
  let n = 0;
  let uid = "";
  const setup = () => {
    const db = getDb();
    migrate(db);
    uid = "u-first-" + ++n;
    addUser(db, uid);
    return db;
  };
  const load = async () => (await import("@/app/(app)/calendar/first-plan")).ensureFirstPlan;

  it("AC-8.7 runs one planner run when the user has no planned sessions, and only once", async () => {
    const db = setup();
    const ensureFirstPlan = await load();
    const run = vi.fn(async (_userId: string) => {
      db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('p1-${uid}','${uid}','Plan','2026-11-13T14:00:00.000Z','2026-11-13T15:00:00.000Z','planned',0,'agent')`).run();
    });
    await ensureFirstPlan(db, uid, run);
    await ensureFirstPlan(db, uid, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toBe(uid);
  });

  it("AC-8.7 does not run when the user already has a planned session", async () => {
    const db = setup();
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('p2-${uid}','${uid}','Old','2026-11-01T14:00:00.000Z','2026-11-01T15:00:00.000Z','done',0,'agent')`).run();
    const ensureFirstPlan = await load();
    const run = vi.fn(async (_userId: string) => {});
    await ensureFirstPlan(db, uid, run);
    expect(run).not.toHaveBeenCalled();
  });

  it("AC-8.7 concurrent calls with no sessions still run once (guard)", async () => {
    const db = setup();
    db.prepare(`DELETE FROM planned_sessions WHERE user_id = '${uid}'`).run();
    const ensureFirstPlan = await load();
    const run = vi.fn(async (_userId: string) => {
      await new Promise((r) => setTimeout(r, 5));
    });
    await Promise.all([ensureFirstPlan(db, uid, run), ensureFirstPlan(db, uid, run)]);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

void act;
