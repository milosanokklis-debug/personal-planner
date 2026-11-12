import { describe, expect, it } from "vitest";

import { sourceColorIndex, type SlottedItem } from "@/components/calendar/format";
import { SESSIONS_ID, filterHidden, miniMonthGrid, railCalendars } from "@/components/calendar/rail-filter";
import { CAL_PALETTE, itemTone } from "@/components/calendar/tone";

const item = (over: Partial<SlottedItem>): SlottedItem => ({
  id: "i-1",
  kind: "event",
  title: "T",
  start: "2026-12-01T15:00:00.000Z",
  end: "2026-12-01T16:00:00.000Z",
  allDay: false,
  ...over,
});
const ev = (id: string, calendarId: string | null, calendars?: { id: string; name: string }[]) =>
  item({ id, calendarId, calendars });
const sess = () => item({ id: "s-1", kind: "session", status: "planned" });

describe("AC-4.1 miniMonthGrid", () => {
  it.each(["2026-02-10", "2026-03-15", "2026-11-12", "2026-08-31", "2027-05-01"])(
    "AC-4.1 grid for %s is 6 rows x 7, Monday first",
    (d) => {
      const g = miniMonthGrid(d, d, d);
      expect(g).toHaveLength(6);
      for (const row of g) expect(row).toHaveLength(7);
      for (const row of g) expect(new Date(`${row[0].date}T00:00:00Z`).getUTCDay()).toBe(1);
    },
  );
  it("AC-4.1 exactly one isToday and one isSelected when in range", () => {
    const g = miniMonthGrid("2026-11-01", "2026-11-20", "2026-11-12").flat();
    expect(g.filter((d) => d.isToday).map((d) => d.date)).toEqual(["2026-11-12"]);
    expect(g.filter((d) => d.isSelected).map((d) => d.date)).toEqual(["2026-11-20"]);
  });
  it("AC-4.1 out-of-month days have inMonth false", () => {
    const g = miniMonthGrid("2026-02-10", "2026-02-10", "2026-02-10").flat();
    for (const d of g) expect(d.inMonth).toBe(d.date.startsWith("2026-02"));
    expect(g.filter((d) => d.inMonth)).toHaveLength(28);
  });
  it("AC-4.1 first cell is the Monday on/before the 1st; 42 consecutive days", () => {
    const flat = (m: string) => miniMonthGrid(m, m, m).flat().map((d) => d.date);
    const nov = flat("2026-11-12");
    expect(nov[0]).toBe("2026-10-26");
    expect(nov[41]).toBe("2026-12-06");
    expect(flat("2026-02-10")[0]).toBe("2026-01-26");
    expect(flat("2026-03-15")[0]).toBe("2026-02-23");
    for (const dates of [nov, flat("2026-02-10")]) {
      expect(dates).toHaveLength(42);
      dates.forEach((d, i) => {
        if (i > 0) expect(Date.parse(`${d}T00:00:00Z`) - Date.parse(`${dates[i - 1]}T00:00:00Z`)).toBe(86_400_000);
      });
    }
  });
  it("AC-4.1 selected in another month and today in leading/trailing cells", () => {
    const g = miniMonthGrid("2026-11-12", "2026-12-02", "2026-10-28").flat();
    const sel = g.filter((d) => d.isSelected);
    expect(sel.map((d) => d.date)).toEqual(["2026-12-02"]);
    expect(sel[0].inMonth).toBe(false);
    const today = g.filter((d) => d.isToday);
    expect(today.map((d) => d.date)).toEqual(["2026-10-28"]);
    expect(today[0].inMonth).toBe(false);
    const g2 = miniMonthGrid("2026-11-12", "2026-11-12", "2026-12-05").flat();
    const t2 = g2.find((d) => d.isToday);
    expect(t2).toMatchObject({ date: "2026-12-05", inMonth: false });
    expect(g2.filter((d) => d.isSelected).map((d) => d.date)).toEqual(["2026-11-12"]);
  });
  it("AC-4.1 hrefs are day-view links", () => {
    const days = miniMonthGrid("2026-11-12", "2026-11-12", "2026-11-12").flat();
    expect(days).toHaveLength(42);
    for (const d of days)
      expect(d.href).toBe(`/calendar?view=day&date=${d.date}`);
  });
});

describe("AC-4.2 filterHidden", () => {
  const a = ev("a", "cal-a", [{ id: "cal-a", name: "A" }]);
  const b = ev("b", "cal-b", [{ id: "cal-b", name: "B" }]);
  const merged = ev("m", "cal-a", [{ id: "cal-a", name: "A" }, { id: "cal-b", name: "B" }]);
  const none = ev("n", null);
  const s = sess();
  const all = [a, b, merged, none, s];

  it("AC-4.2 empty set returns all", () => {
    expect(filterHidden(all, new Set())).toEqual(all);
  });
  it("AC-4.2 removes only hidden-calendar items, keeps order, sessions and calendar-less events", () => {
    expect(filterHidden(all, new Set(["cal-a"])).map((i) => i.id)).toEqual(["b", "m", "n", "s-1"]);
  });
  it("AC-4.2 merged event dropped only when all its calendars are hidden", () => {
    expect(filterHidden(all, new Set(["cal-a", "cal-b"])).map((i) => i.id)).toEqual(["n", "s-1"]);
  });
  it("AC-4.2 preserves input order for unsorted input", () => {
    const input = [none, merged, s, b, a];
    expect(filterHidden(input, new Set(["cal-b"])).map((i) => i.id)).toEqual(["n", "m", "s-1", "a"]);
    expect(filterHidden(input, new Set(["cal-a"])).map((i) => i.id)).toEqual(["n", "m", "s-1", "b"]);
  });
  it("AC-4.2 event with calendarId but no/empty calendars is hidden by that id", () => {
    const noList = ev("x", "cal-a");
    const emptyList = ev("y", "cal-a", []);
    const other = ev("z", "cal-b");
    expect(filterHidden([noList, emptyList, other], new Set(["cal-a"])).map((i) => i.id)).toEqual(["z"]);
  });
  it("AC-4.2 mixed hidden set with sessions and a calendar", () => {
    expect(filterHidden(all, new Set([SESSIONS_ID, "cal-a"])).map((i) => i.id)).toEqual(["b", "m", "n"]);
  });
  it("AC-4.2 sessions dropped only when SESSIONS_ID hidden", () => {
    expect(filterHidden(all, new Set([SESSIONS_ID])).map((i) => i.id)).toEqual(["a", "b", "m", "n"]);
  });
});

describe("AC-4.2 railCalendars", () => {
  it("AC-4.2 unique calendars sorted by name (not id), sessions excluded", () => {
    const items = [
      ev("1", "cal-z", [{ id: "cal-z", name: "Alpha" }]),
      ev("2", "cal-a", [{ id: "cal-a", name: "Zed" }, { id: "cal-z", name: "Alpha" }]),
      sess(),
    ];
    expect(railCalendars(items).map((c) => [c.id, c.name])).toEqual([
      ["cal-z", "Alpha"],
      ["cal-a", "Zed"],
    ]);
  });
  it("AC-4.2 swatch fill matches the palette colour itemTone gives that calendar", () => {
    expect(sourceColorIndex("cal-b", 8)).not.toBe(sourceColorIndex("event", 8));
    const e = ev("1", "cal-b", [{ id: "cal-b", name: "B" }]);
    const [cal] = railCalendars([e]);
    expect(cal?.fill).toBe(CAL_PALETTE[sourceColorIndex("cal-b", 8)].fill);
    expect(itemTone(e)).toContain(cal?.fill);
  });
  it("AC-4.2 swatch follows colorSlot when an item has one", () => {
    const e = { ...ev("1", "cal-b", [{ id: "cal-b", name: "B" }]), colorSlot: 6 };
    expect(sourceColorIndex("cal-b", 8)).not.toBe(6);
    const [cal] = railCalendars([e]);
    expect(cal?.fill).toBe(CAL_PALETTE[6].fill);
    expect(itemTone(e)).toContain(cal?.fill);
  });
  it("AC-4.2 calendar only in a merged event's list is listed with its hashed colour", () => {
    const m = ev("m", "cal-a", [{ id: "cal-a", name: "A" }, { id: "cal-b", name: "B" }]);
    const cals = railCalendars([m]);
    expect(cals.map((c) => c.id)).toEqual(["cal-a", "cal-b"]);
    expect(cals.find((c) => c.id === "cal-b")?.fill).toBe(CAL_PALETTE[sourceColorIndex("cal-b", 8)].fill);
  });
});
