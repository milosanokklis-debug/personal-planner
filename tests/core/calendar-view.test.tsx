// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CalendarView } from "@/components/calendar/calendar-view";
import type { CalItem, CalView } from "@/components/calendar/layout";

// DayView uses the app router, which is not mounted in jsdom.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

// Nov 2026 is EST (UTC-5): 09:00 ET = 14:00Z.
const z = (d: number, h: number) => new Date(Date.UTC(2026, 10, d, h + 5)).toISOString();
const items: CalItem[] = [
  { id: "e1", kind: "event", title: "Standup", start: z(12, 9), end: z(12, 10), allDay: false },
  { id: "s1", kind: "session", title: "Focus block", start: z(12, 13), end: z(12, 15), allDay: false, status: "done" },
];

const VIEWS: CalView[] = ["day", "week", "month", "year"];
const LABEL: Record<CalView, string> = { day: "Day", week: "Week", month: "Month", year: "Year" };
const STAT_TEXTS = ["Events this week", "Events this day", "Planned hours", "Sessions done"];

const renderView = (view: CalView) =>
  render(<CalendarView view={view} date="2026-11-12" today="2026-11-12" items={items} sessions={[]} explicitView />);

describe("AC-3.1 calendar view has no stat cards", () => {
  for (const view of VIEWS) {
    it(`AC-3.1 ${view} view shows no stat card texts`, () => {
      const { container } = renderView(view);
      const text = container.textContent ?? "";
      for (const t of STAT_TEXTS) expect(text, `"${t}" should be absent in ${view}`).not.toContain(t);
    });

    it(`AC-3.1 ${view} view keeps the view nav and Today/Previous/Next links`, () => {
      renderView(view);
      const nav = screen.getByRole("navigation", { name: "Calendar view" });
      const links = within(nav).getAllByRole("link");
      expect(links).toHaveLength(4);
      expect(links.map((l) => l.textContent?.trim())).toEqual(VIEWS.map((v) => LABEL[v]));
      expect(screen.getByRole("link", { name: "Today" })).toBeTruthy();
      expect(screen.getByRole("link", { name: `Previous ${view}` })).toBeTruthy();
      expect(screen.getByRole("link", { name: `Next ${view}` })).toBeTruthy();
    });
  }
});
