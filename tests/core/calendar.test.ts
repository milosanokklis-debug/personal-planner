// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));

import { CalendarView } from "@/components/calendar/calendar-view";
import { loadCalendarItems } from "@/components/calendar/data";
import { monthGrid, navigate, weekLayout, type CalItem } from "@/components/calendar/layout";
import { migrate, openDb, upsertEvent } from "@/lib/db";

vi.hoisted(() => {
  process.env.TZ = "Pacific/Kiritimati";
});

afterEach(cleanup);

const item = (id: string, start: string, end: string, allDay = false): CalItem => ({
  id, kind: "event", title: id, start, end, allDay,
});

describe("week layout (AC-9.1)", () => {
  const items = [
    item("thu", "2026-12-17T14:00:00.000Z", "2026-12-17T15:00:00.000Z"),
    item("late", "2026-12-16T03:00:00.000Z", "2026-12-16T04:00:00.000Z"),
    item("a", "2026-12-16T15:00:00.000Z", "2026-12-16T16:00:00.000Z"),
    item("b", "2026-12-16T15:30:00.000Z", "2026-12-16T16:30:00.000Z"),
    item("allday", "2026-12-18T00:00:00.000Z", "2026-12-19T00:00:00.000Z", true),
    item("c", "2026-12-16T20:00:00.000Z", "2026-12-16T21:00:00.000Z"),
  ];
  const { days } = weekLayout(items, "2026-12-17");
  const day = (d: string) => days.find((x) => x.date === d)!;

  it("has 7 days Monday to Sunday", () => {
    expect(days.map((d) => d.date)).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20",
    ]);
  });
  it("places items in ET with percent top/height", () => {
    const t = day("2026-12-17").timed;
    expect(t).toHaveLength(1);
    expect(t[0].item.id).toBe("thu");
    expect(t[0].top).toBeCloseTo(37.5, 4);
    expect(t[0].height).toBeCloseTo(4.1667, 3);
    expect(t[0].lane).toBe(0);
    expect(t[0].lanes).toBe(1);
  });
  it("puts a late-evening UTC item on the previous ET day", () => {
    const late = day("2026-12-15").timed.find((x) => x.item.id === "late")!;
    expect(late.top).toBeCloseTo((22 * 60) / 1440 * 100, 4);
    expect(day("2026-12-16").timed.map((x) => x.item.id)).not.toContain("late");
  });
  it("gives overlapping items distinct lanes", () => {
    const t = day("2026-12-16").timed;
    expect(t).toHaveLength(3);
    const pair = t.filter((x) => x.item.id !== "c");
    expect(pair.every((x) => x.lanes === 2)).toBe(true);
    expect(new Set(pair.map((x) => x.lane))).toEqual(new Set([0, 1]));
    const c = t.find((x) => x.item.id === "c")!;
    expect(c.lane).toBe(0);
    expect(c.lanes).toBe(1);
  });
  it("keeps all-day items out of timed", () => {
    expect(day("2026-12-18").allDay.map((x) => x.id)).toEqual(["allday"]);
    expect(day("2026-12-18").timed).toHaveLength(0);
    expect(day("2026-12-17").allDay).toEqual([]);
    expect(day("2026-12-19").allDay).toEqual([]);
  });
});

describe("month grid (AC-9.2)", () => {
  const rows = monthGrid("2026-12-17");
  const cells = rows.flatMap((r) => r.days);
  it("is 6 rows x 7 starting Monday 2026-11-30", () => {
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.days.length === 7)).toBe(true);
    expect(cells).toHaveLength(42);
    expect(cells[0].date).toBe("2026-11-30");
  });
  it("mutes days outside the month", () => {
    expect(cells.filter((c) => c.muted).map((c) => c.date)).toEqual([
      "2026-11-30", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05",
      "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10",
    ]);
    expect(cells.find((c) => c.date === "2026-12-17")!.muted).toBe(false);
  });
  it("bands only the row containing the date", () => {
    const banded = rows.filter((r) => r.band);
    expect(banded).toHaveLength(1);
    expect(banded[0].days.map((d) => d.date)).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20",
    ]);
  });
});

describe("navigate (AC-9.3)", () => {
  it("steps days and weeks across DST", () => {
    expect(navigate("day", "2026-03-08", 1)).toBe("2026-03-09");
    expect(navigate("day", "2026-03-08", -1)).toBe("2026-03-07");
    expect(navigate("day", "2026-11-01", 1)).toBe("2026-11-02");
    expect(navigate("day", "2026-03-09", -1)).toBe("2026-03-08");
    expect(navigate("week", "2026-03-08", 1)).toBe("2026-03-15");
    expect(navigate("week", "2026-03-08", -1)).toBe("2026-03-01");
  });
  it("crosses year end", () => {
    expect(navigate("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(navigate("month", "2026-12-17", 1)).toBe("2027-01-17");
    expect(navigate("month", "2027-01-17", -1)).toBe("2026-12-17");
    expect(navigate("week", "2026-12-28", 1)).toBe("2027-01-04");
    expect(navigate("week", "2027-01-04", -1)).toBe("2026-12-28");
  });
  it("clamps months and years to length", () => {
    expect(navigate("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(navigate("year", "2028-02-29", 1)).toBe("2029-02-28");
    expect(navigate("year", "2028-02-29", -1)).toBe("2027-02-28");
  });
});

describe("loadCalendarItems (AC-9.4)", () => {
  it("returns only the given user's events and sessions", () => {
    const db = openDb(":memory:");
    migrate(db);
    for (const u of ["u-1", "u-2"]) {
      db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
      upsertEvent(db, {
        id: `ev-${u}`, user_id: u, source: "google", external_id: `x-${u}`, title: `event ${u}`,
        start: "2026-12-17T14:00:00.000Z", end: "2026-12-17T15:00:00.000Z",
      });
      db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end") VALUES(?,?,?,?,?)`).run(
        `ps-${u}`, u, `session ${u}`, "2026-12-17T16:00:00.000Z", "2026-12-17T17:00:00.000Z",
      );
    }
    const out = loadCalendarItems(db, "u-1", "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z");
    expect(out.map((i) => i.id).sort()).toEqual(["ev-u-1", "ps-u-1"]);
    expect(out.find((i) => i.id === "ev-u-1")!.kind).toBe("event");
    expect(out.find((i) => i.id === "ps-u-1")!.kind).toBe("session");
  });
});

describe("CalendarView empty state (AC-9.5)", () => {
  it("renders with no items and shows the empty hint", () => {
    render(createElement(CalendarView, { view: "week", date: "2026-12-17", today: "2026-12-17", items: [] }));
    expect(screen.getByTestId("calendar-empty")).toBeTruthy();
  });
  it("hides the empty hint when an item is rendered (AC-9.5)", () => {
    const items = [item("one", "2026-12-17T14:00:00.000Z", "2026-12-17T15:00:00.000Z")];
    render(createElement(CalendarView, { view: "week", date: "2026-12-17", today: "2026-12-17", items }));
    expect(screen.queryByTestId("calendar-empty")).toBeNull();
  });
});
