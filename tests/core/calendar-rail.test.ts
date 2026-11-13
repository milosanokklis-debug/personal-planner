import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { type SlottedItem } from "@/components/calendar/format";
import { blockTypeOf } from "@/components/calendar/block-type";
import { weekLayout } from "@/components/calendar/layout";
import { LeftRail } from "@/components/calendar/left-rail";
import * as railFilter from "@/components/calendar/rail-filter";
import { miniMonthGrid } from "@/components/calendar/rail-filter";
import { itemTone } from "@/components/calendar/tone";

const item = (over: Partial<SlottedItem>): SlottedItem => ({
  id: "i-1",
  kind: "event",
  title: "T",
  start: "2026-12-01T15:00:00.000Z",
  end: "2026-12-01T16:00:00.000Z",
  allDay: false,
  ...over,
});
const ses = (id: string, category: string, title: string) =>
  item({ id, kind: "session", category, title, status: "planned" });
const ev = (id: string, title: string) => item({ id, title });
const rf = railFilter as unknown as {
  railTypes: (items: SlottedItem[]) => { id: string; label: string; fill: string }[];
  filterHiddenTypes: <T extends SlottedItem>(items: T[], hidden: ReadonlySet<string>) => T[];
};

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

describe("AC-2 block-type legend rail", () => {
  const items = [
    ev("e1", "Biology lecture"),
    ses("s1", "free", "Free"),
    ses("s2", "routine", "Sleep"),
    ses("s3", "task", "Essay"),
    ev("e2", "Chem class"),
    ses("s4", "free", "Free"),
  ];

  it("AC-2.1 railTypes lists one entry per block type present, sorted by label", () => {
    expect(typeof rf.railTypes).toBe("function");
    const types = rf.railTypes(items);
    expect(types.map((t) => t.label)).toEqual(["Class", "Free", "Homework", "Sleep"]);
    expect(types.map((t) => t.id)).toEqual(["class", "free", "homework", "sleep"]);
  });
  it("AC-2.1 railTypes fill equals the fill itemTone uses and names no calendar", () => {
    expect(typeof rf.railTypes).toBe("function");
    const withCal = [item({ id: "c1", title: "Chem class", calendarId: "cal-x", calendars: [{ id: "cal-x", name: "Personal Cal" }] })];
    const [t] = rf.railTypes(withCal);
    expect(t.fill).toMatch(/^#[0-9a-f]{6}$/i);
    expect(itemTone(withCal[0])).toContain(t.fill);
    expect(JSON.stringify(rf.railTypes(withCal))).not.toContain("Personal Cal");
  });
  it("AC-2.2 filterHiddenTypes drops items of hidden block types, keeps order", () => {
    expect(typeof rf.filterHiddenTypes).toBe("function");
    expect(rf.filterHiddenTypes(items, new Set(["free"])).map((i) => i.id)).toEqual(["e1", "s2", "s3", "e2"]);
    expect(rf.filterHiddenTypes(items, new Set(["free", "class"])).map((i) => i.id)).toEqual(["s2", "s3"]);
    expect(rf.filterHiddenTypes(items, new Set()).map((i) => i.id)).toEqual(items.map((i) => i.id));
    expect(blockTypeOf(items[1]).id).toBe("free");
  });
  it("AC-2.3 LeftRail renders a Block types heading and no Calendars heading", () => {
    const props = {
      date: "2026-12-01", today: "2026-12-01", hidden: new Set<string>(), onToggle: () => {},
      calendars: [], types: rf.railTypes ? rf.railTypes(items) : [],
    };
    const html = renderToStaticMarkup(createElement(LeftRail, props as never));
    expect(html).toContain("Block types");
    expect(html).not.toContain("Calendars");
  });
  it("AC-2.4 a sleep session lands in the week-layout backdrop like a free block, with real height", () => {
    const sleep = item({
      id: "sl", kind: "session", category: "routine", title: "Sleep",
      start: "2026-12-02T03:00:00.000Z", end: "2026-12-02T04:00:00.000Z",
    });
    const day = weekLayout([sleep], "2026-12-02").days.find((d) => d.timed.length > 0)!;
    const p = day.timed[0];
    expect(p.item.id).toBe("sl");
    expect(p.lane).toBe(0);
    expect(p.width).toBe(1);
    expect(p.heightPx).toBeCloseTo(56 * 1, 5);
    const short = item({ ...sleep, id: "sh", end: "2026-12-02T03:10:00.000Z" });
    const free = item({ ...short, id: "fr", category: "free", title: "Free" });
    const hp = (it: SlottedItem) => weekLayout([it], "2026-12-02").days.flatMap((d) => d.timed)[0].heightPx;
    expect(hp(short)).toBe(hp(free));
  });
});

describe("AC-4.1 legend for generic events", () => {
  it("AC-4.1 plain ask events list one Event entry with the slate swatch, no Soft commitment", () => {
    const evs = [item({ id: "d1", title: "Dentist", triageClass: "ask" }), item({ id: "d2", title: "Lunch with Sam", triageClass: "ask" })];
    const types = rf.railTypes(evs);
    expect(types.map((t) => t.id)).toEqual(["event"]);
    expect(types[0].label).toBe("Event");
    expect(types[0].fill).toBe("#3b4256");
  });
});
