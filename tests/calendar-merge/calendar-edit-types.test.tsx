// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CalendarView } from "@/components/calendar/calendar-view";
import type { CalItem } from "@/components/calendar/layout";

// Every session block gets the Actions menu, including quiet types (free, sleep) and short ones.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: "x" }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Nov 2026 is EST (UTC-5).
const z = (hr: number, min = 0) => new Date(Date.UTC(2026, 10, 12, hr + 5, min)).toISOString();
const session = (id: string, title: string, category: string | undefined, sh: number, sm: number, eh: number, em: number): CalItem =>
  ({ id, kind: "session", title, start: z(sh, sm), end: z(eh, em), allDay: false, status: "planned", locked: false, source: "agent", category }) as CalItem;

const cases = [
  { name: "ordinary session", item: session("t1", "Focus block", undefined, 9, 0, 11, 0) },
  { name: "homework (task)", item: session("t2", "Read chapter", "task", 11, 30, 12, 30) },
  { name: "free (long)", item: session("t3", "Open time", "free", 13, 0, 15, 0) },
  { name: "free (short, 15 min)", item: session("t4", "Breather", "free", 15, 30, 15, 45) },
  { name: "sleep", item: session("t5", "Sleep", "routine", 22, 0, 23, 30) },
  { name: "sleep (short nap, 15 min)", item: session("t6", "Quick nap", "routine", 16, 0, 16, 15) },
];
const quiet = cases.filter((c) => /free|sleep/.test(c.name));

const renderItems = (list: CalItem[]) =>
  render(<CalendarView view="day" date="2026-11-12" today="2026-11-12" items={list} sessions={[]} explicitView />);
const calls = (method: string, urlPart: string) =>
  fetchMock.mock.calls.filter(([u, o]) => String(u).includes(urlPart) && (o?.method ?? "GET") === method);
const openMenu = async (title: string) => {
  const btn = screen.getByRole("button", { name: `Actions for ${title}` });
  btn.focus();
  fireEvent.pointerDown(btn, { button: 0, ctrlKey: false, pointerId: 1, pointerType: "mouse" });
  fireEvent.click(btn);
  await screen.findByRole("menu");
};

describe("AC-3.1 every session type has the Actions menu", () => {
  for (const { name, item } of cases) {
    it(`AC-3.1 ${name}: Actions button opens a menu with Edit and Delete`, async () => {
      renderItems([item]);
      await openMenu(item.title as string);
      expect(screen.getAllByRole("menuitem").map((i) => i.textContent?.trim())).toEqual(["Edit", "Delete"]);
    });
  }
});

describe("AC-3.3 Delete works for previously unclickable types", () => {
  for (const { name, item } of quiet) {
    it(`AC-3.3 ${name}: Delete sends DELETE for the session`, async () => {
      renderItems([item]);
      await openMenu(item.title as string);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
      await waitFor(() => expect(calls("DELETE", `/api/planner/sessions/${item.id}`)).toHaveLength(1));
    });
  }
});

describe("AC-3.2 imported events stay read-only", () => {
  it("AC-3.2 an event has no block-/resize- marker and no Actions menu, next to quiet sessions", () => {
    const ev: CalItem = { id: "e9", kind: "event", title: "Standup", start: z(9), end: z(10), allDay: false };
    renderItems([ev, ...quiet.map((c) => c.item)]);
    expect(screen.getByText("Standup")).toBeTruthy();
    expect(screen.queryByTestId("block-e9")).toBeNull();
    expect(screen.queryByTestId("resize-e9")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions for Standup" })).toBeNull();
  });
});
