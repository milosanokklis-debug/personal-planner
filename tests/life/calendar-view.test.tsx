// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

import { CalendarView } from "@/components/life/calendar-view";
import type { CalendarItem } from "@/lib/life/calendar";

afterEach(() => {
  cleanup();
  push.mockClear();
});

const items: CalendarItem[] = [
  { id: "e1", kind: "event", title: "Standup", start: "2026-02-04T14:00:00.000Z", end: "2026-02-04T14:30:00.000Z", allDay: false, days: ["2026-02-04"] },
  { id: "s1", kind: "session", title: "Study", start: "2026-02-05T15:00:00.000Z", end: "2026-02-05T16:00:00.000Z", allDay: false, days: ["2026-02-05"] },
  { id: "e2", kind: "event", title: "Trip", start: "2026-02-06T00:00:00.000Z", end: "2026-02-08T00:00:00.000Z", allDay: true, days: ["2026-02-06", "2026-02-07"] },
];
const base = { view: "week" as const, date: "2026-02-04", today: "2026-02-04", tz: "UTC" };
const root = () => screen.getByRole("region", { name: "Calendar" });
const tab = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
const label = () => screen.getByRole("heading", { level: 2 }).textContent;

describe("CalendarView states", () => {
  it("loading shows a busy skeleton", () => {
    render(<CalendarView {...base} state="loading" />);
    expect(root().querySelector("[aria-busy='true']")).toBeTruthy();
    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
  });

  it("empty shows an empty message", () => {
    render(<CalendarView {...base} state="empty" items={[]} />);
    expect(screen.getByText("Nothing scheduled this week.")).toBeTruthy();
  });

  it("error shows an alert whose Retry calls onRetry", () => {
    const onRetry = vi.fn();
    render(<CalendarView {...base} state="error" onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("error without onRetry refreshes the route", () => {
    render(<CalendarView {...base} state="error" />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("success shows items with times and all-day labels on their days", () => {
    render(<CalendarView {...base} state="success" items={items} />);
    const wed = screen.getByRole("region", { name: "Wed 4" });
    expect(within(wed).getByText("Standup")).toBeTruthy();
    expect(within(wed).getByText("2:00 PM")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Sat 7" })).getByText("All day")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Wed 4" }).getAttribute("data-today")).toBe("true");
  });
});

describe("CalendarView navigation", () => {
  it("tabs switch the view and push the view param", () => {
    render(<CalendarView {...base} state="success" items={items} />);
    expect(root().getAttribute("data-view")).toBe("week");
    expect(label()).toBe("Feb 1 – 7, 2026");
    tab("Month");
    expect(root().getAttribute("data-view")).toBe("month");
    expect(label()).toBe("February 2026");
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining("view=month"));
    tab("Day");
    expect(root().getAttribute("data-view")).toBe("day");
    expect(label()).toBe("Wednesday, February 4, 2026");
  });

  it("previous, next and today change the range label", () => {
    render(<CalendarView {...base} state="success" items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("Feb 8 – 14, 2026");
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining("date=2026-02-11"));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(label()).toBe("Jan 25 – 31, 2026");
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(label()).toBe("Feb 1 – 7, 2026");
  });

  it("follows new view and date props, as after browser back", () => {
    const { rerender } = render(<CalendarView {...base} state="success" items={items} />);
    rerender(<CalendarView {...base} view="month" date="2026-03-10" state="success" items={items} />);
    expect(root().getAttribute("data-view")).toBe("month");
    expect(label()).toBe("March 2026");
  });

  it("month view has a 7-column table and a phone agenda list of days with items", () => {
    render(<CalendarView {...base} view="month" state="success" items={items} />);
    expect(screen.getByRole("table", { name: "February 2026" })).toBeTruthy();
    const agenda = screen.getByRole("list", { name: "Agenda" });
    expect(within(agenda).getAllByRole("listitem")).toHaveLength(4);
    expect(within(agenda).getByText("Study")).toBeTruthy();
  });
});
