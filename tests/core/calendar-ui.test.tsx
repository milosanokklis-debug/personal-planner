// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { dayLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { MonthGrid } from "@/components/calendar/month-grid";
import { WeekGrid } from "@/components/calendar/week-grid";

afterEach(cleanup);

/* eslint-disable @typescript-eslint/no-explicit-any */
// Nov 2026 is EST (UTC-5): 09:00 ET = 14:00Z.
const D = "2026-11-12";
const DATES = ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"];
const z = (h: number, m = 0) => `${D}T${String(h + 5).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;
const mk = (id: string, start: string, end: string, extra: Partial<CalItem> = {}): CalItem => ({
  id, kind: "event", title: id, start, end, allDay: false, ...extra,
});
const timeGrid = async (props: Record<string, unknown>) => {
  const mod = resolve(process.cwd(), "src/components/calendar/time-grid.tsx"); // variable: module does not exist yet
  const { TimeGrid } = (await import(/* @vite-ignore */ mod)) as any;
  return render(<TimeGrid dates={DATES} today="2026-11-20" {...props} />);
};
const meeting = mk("Standup", z(9), z(10), {
  calendars: [{ id: "c1", name: "Work Cal" }], url: "https://example.com/standup", location: "Room 4",
});

describe("AC-4.1 open detail by click and Enter", () => {
  it("AC-4.1 clicking a chip opens a dialog named by the title with time range, calendar, link, location", async () => {
    await timeGrid({ items: [meeting] });
    fireEvent.click(screen.getByRole("button", { name: "Standup, 9:00 AM" }));
    const dlg = screen.getByRole("dialog", { name: "Standup" });
    expect(dlg.textContent).toContain("9:00 AM – 10:00 AM");
    expect(dlg.textContent).toContain("Work Cal");
    expect(dlg.textContent).toContain("Room 4");
    expect(within(dlg).getByRole("link").getAttribute("href")).toBe("https://example.com/standup");
  });
  it("AC-4.1 Enter on a focused chip opens the dialog", async () => {
    await timeGrid({ items: [meeting] });
    const chip = screen.getByRole("button", { name: "Standup, 9:00 AM" });
    chip.focus();
    fireEvent.keyDown(chip, { key: "Enter" });
    fireEvent.click(chip); // browsers synthesize click from Enter on buttons
    expect(screen.getByRole("dialog", { name: "Standup" })).toBeTruthy();
  });
  it("AC-4.1 Escape closes the dialog and focus returns to the chip", async () => {
    await timeGrid({ items: [meeting] });
    const chip = screen.getByRole("button", { name: "Standup, 9:00 AM" });
    fireEvent.click(chip);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Standup" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });
});

describe("AC-4.2 all four kinds are focusable buttons with names", () => {
  it("AC-4.2 timed, all-day, due (assignment) and zero-length chips are named buttons", async () => {
    const items = [
      meeting,
      mk("Holiday", `${D}T00:00:00.000Z`, "2026-11-13T00:00:00.000Z", { allDay: true }),
      mk("Essay", z(23), z(23, 30), { eventKind: "assignment" }),
      mk("Ping", z(14), z(14)),
    ];
    await timeGrid({ items });
    expect(screen.getByRole("button", { name: "Standup, 9:00 AM" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Holiday, all day" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Essay, 11:00 PM" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ping, 2:00 PM" })).toBeTruthy();
  });
});

describe("AC-4.3 +N more flow", () => {
  const hidden = [
    ...["a", "b", "c", "d"].map((id) => mk(id, z(9), z(12))),
    mk("h1", z(11), z(12)), mk("h2", z(11), z(12)), mk("h3", z(11), z(12)),
  ];
  it("AC-4.3 layout: more.topPx equals the first hidden item's topPx, not the cluster start", () => {
    const d = dayLayout([...["a", "b", "c", "d"].map((id) => mk(id, z(9), z(12))), mk("h1", z(11), z(12))], D, 56);
    expect(d.more).toHaveLength(1);
    expect(d.more[0].topPx).toBe(11 * 56);
    expect(d.more[0].top).toBeCloseTo((11 * 56 / (24 * 56)) * 100, 4);
  });
  it("AC-4.3 '+3 more' opens a list of hidden items; choosing one opens its detail", async () => {
    await timeGrid({ items: hidden });
    fireEvent.click(screen.getByRole("button", { name: "+3 more" }));
    const list = screen.getByRole("dialog");
    fireEvent.click(within(list).getByRole("button", { name: "h2, 11:00 AM" }));
    expect(screen.getByRole("dialog", { name: "h2" })).toBeTruthy();
  });
});

describe("AC-4.4 compact chips put the title first", () => {
  it("AC-4.4 15-minute event is data-compact with title before time in DOM order", async () => {
    await timeGrid({ items: [mk("Quick", z(9), z(9, 15))] });
    const chip = screen.getByRole("button", { name: "Quick, 9:00 AM" });
    expect(chip.getAttribute("data-compact")).toBe("true");
    const t = chip.textContent ?? "";
    expect(t.indexOf("Quick")).toBeGreaterThanOrEqual(0);
    expect(t.indexOf("Quick")).toBeLessThan(t.indexOf("9:00"));
  });
  it("AC-4.4 a one-hour event is not compact", async () => {
    await timeGrid({ items: [meeting] });
    expect(screen.getByRole("button", { name: "Standup, 9:00 AM" }).getAttribute("data-compact")).not.toBe("true");
  });
});

describe("AC-4.5 grid defaults, due strip, all-day row, month", () => {
  const scrollTop = () => (screen.getByTestId("time-grid-scroll") as HTMLElement).scrollTop;
  it("AC-4.5 initial scroll is 7:00 (392px) when today is not in view", async () => {
    await timeGrid({ items: [] });
    expect(scrollTop()).toBe(7 * 56);
  });
  it("AC-4.5 today after 8:00 ET scrolls to one hour before now (14:30 ET -> 728)", async () => {
    await timeGrid({ items: [], today: D, now: new Date(`${D}T19:30:00.000Z`) });
    expect(scrollTop()).toBe(13 * 56);
  });
  it("AC-4.5 today before 8:00 ET keeps 7:00 (392)", async () => {
    await timeGrid({ items: [], today: D, now: new Date(`${D}T11:00:00.000Z`) });
    expect(scrollTop()).toBe(392);
  });
  it("AC-4.5 day header links to the day view", async () => {
    await timeGrid({ items: [] });
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain(`/calendar?view=day&date=${D}`);
  });
  it("AC-4.5 due items sit in the Due region and all-day items in the All-day row", async () => {
    await timeGrid({
      items: [
        mk("Essay", z(23), z(23, 30), { eventKind: "assignment" }),
        mk("Holiday", `${D}T00:00:00.000Z`, "2026-11-13T00:00:00.000Z", { allDay: true }),
      ],
    });
    expect(within(screen.getByRole("region", { name: "Due" })).getByRole("button", { name: /^Essay/ })).toBeTruthy();
    expect(within(screen.getByLabelText("All-day")).getByRole("button", { name: "Holiday, all day" })).toBeTruthy();
  });
  it("AC-4.5 WeekGrid renders chips as buttons that open detail", () => {
    render(<WeekGrid items={[meeting]} date={D} today="2026-11-20" />);
    fireEvent.click(screen.getByRole("button", { name: "Standup, 9:00 AM" }));
    expect(screen.getByRole("dialog", { name: "Standup" })).toBeTruthy();
  });
  it("AC-4.5 month chip is a button opening the same detail; day number stays a link", () => {
    render(<MonthGrid items={[meeting]} date={D} today="2026-11-20" />);
    fireEvent.click(screen.getByRole("button", { name: "Standup, 9:00 AM" }));
    expect(screen.getByRole("dialog", { name: "Standup" }).textContent).toContain("9:00 AM – 10:00 AM");
    expect(screen.getAllByRole("link").length).toBeGreaterThan(0);
  });
});
