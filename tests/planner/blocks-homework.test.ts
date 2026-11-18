import { describe, expect, it } from "vitest";
import { place, placementConfig, validate } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, PlacedBlock, PlaceTask } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const ms = (iso: string) => Date.parse(iso);
const mins = (b: PlacedBlock) => (ms(b.end) - ms(b.start)) / 60000;

type Item = { ref: string; title: string; minutes: number };
const itemsOf = (b: PlacedBlock): Item[] => (b.items ?? []);

function mk(days: number, over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, days), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10, config: placementConfig({ blockTitleItems: 0 }),
    // Task work only lands in task blocks: one all-day block of kind "task" (cap 180) on every day.
    taskBlocks: [{ kind: "task", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 180 }],
    ...over,
  };
}
const task = (o: Partial<PlaceTask> & { ref: string }): PlaceTask => ({ title: o.ref, deadline: L("2026-03-06", "17:00"), estimateMin: 60, priority: 3, ...o });
const school = (ref: string, estimateMin: number, o: Partial<PlaceTask> = {}) => task({ ref, estimateMin, area: "school", ...o });
const taskBlocks = (r: PlaceResult) => r.blocks.filter((b) => b.category === "task");
const sorted = (r: PlaceResult) => [...r.blocks].sort((a, b) => ms(a.start) - ms(b.start));
const errors = (r: PlaceResult, i: PlaceInput) => validate(r, i).filter((v) => v.severity === "error");

describe("AC-1.1 merged homework block", () => {
  it("AC-1.1 three school tasks merge into fewer 'Homework time' blocks, at most 180 min, items sum to length", () => {
    const input = mk(5, { tasks: [school("a", 60, { title: "Essay" }), school("b", 30, { title: "Maths" }), school("c", 30, { title: "Reading" })] });
    const r = place(input);
    const tb = taskBlocks(r);
    expect(tb.length).toBeGreaterThan(0);
    expect(tb.length).toBeLessThan(3);
    const all = tb.flatMap(itemsOf);
    expect(all.map(({ ref, title, minutes }) => ({ ref, title, minutes })).sort((x, y) => x.ref.localeCompare(y.ref))).toEqual([
      { ref: "a", title: "Essay", minutes: 60 },
      { ref: "b", title: "Maths", minutes: 30 },
      { ref: "c", title: "Reading", minutes: 30 },
    ]);
    for (const b of tb) {
      expect(mins(b)).toBeLessThanOrEqual(180);
      expect(b.title).toBe("Homework time");
      const items = itemsOf(b);
      expect(items.length).toBeGreaterThan(0);
      for (const it of items) expect(it.title).toBeTruthy();
      expect(items.reduce((s, i) => s + i.minutes, 0)).toBe(mins(b));
    }
    const refs = new Set(tb.flatMap((b) => itemsOf(b).map((i) => i.ref)));
    expect([...refs].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("AC-1.2 nothing is written after a merged block", () => {
  it("AC-1.2 no free block follows a merged block, no overlaps, validate has no error", () => {
    const input = mk(5, { tasks: [school("a", 60), school("b", 30), school("c", 30)] });
    const r = place(input);
    const s = sorted(r);
    const merged = s.filter((b) => b.category === "task" && itemsOf(b).length > 1);
    expect(merged.length).toBeGreaterThan(0);
    for (const m of merged) {
      expect(s[s.indexOf(m) + 1]?.category).not.toBe("free");
    }
    for (let i = 1; i < s.length; i++) expect(ms(s[i].start)).toBeGreaterThanOrEqual(ms(s[i - 1].end));
    expect(errors(r, input)).toEqual([]);
  });
});

describe("AC-1.1 homework kind", () => {
  it("AC-1.1 kind homework without area school is Homework time", () => {
    const r = place(mk(5, { tasks: [task({ ref: "h", title: "Worksheet", kind: "homework", estimateMin: 60 })], taskBlocks: [{ kind: "homework", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440 }] }));
    const tb = taskBlocks(r);
    expect(tb.length).toBeGreaterThan(0);
    expect(tb[0].title).toBe("Homework time");
    expect(itemsOf(tb[0])[0]).toMatchObject({ ref: "h", title: "Worksheet", minutes: 60 });
  });
});

describe("AC-1.3 non-school task", () => {
  it("AC-1.3 a single kind 'job' task is titled 'Task time' with one item", () => {
    const r = place(mk(5, { tasks: [task({ ref: "j", title: "Invoice", kind: "job", estimateMin: 60 })], taskBlocks: [{ kind: "job", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440 }] }));
    const tb = taskBlocks(r);
    expect(tb.length).toBeGreaterThan(0);
    expect(tb[0].title).toBe("Task time");
    expect(itemsOf(tb[0])).toHaveLength(1);
    expect(itemsOf(tb[0])[0].ref).toBe("j");
    expect(itemsOf(tb[0])[0].title).toBe("Invoice");
    expect(itemsOf(tb[0])[0].minutes).toBe(60);
  });
});

describe("AC-1.4 cap at the block maximum", () => {
  it("AC-1.4 6 h of school tasks: no block over the 90 min cap, total task minutes equal the estimates", () => {
    const dl = L("2026-03-02", "23:00");
    const input = mk(1, { tasks: [school("a", 120, { deadline: dl }), school("b", 120, { deadline: dl }), school("c", 120, { deadline: dl })], taskBlocks: [{ kind: "task", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 90 }] });
    const r = place(input);
    const tb = taskBlocks(r);
    expect(tb.length).toBeGreaterThan(1);
    for (const b of tb) expect(mins(b)).toBeLessThanOrEqual(90);
    expect(tb.reduce((s, b) => s + mins(b), 0)).toBe(360);
    expect(tb.every((b) => itemsOf(b).length > 0)).toBe(true);
  });
});

describe("AC-1.5 deadlines", () => {
  it("AC-1.5 every item ends before its deadline and validator reports no task-past-deadline", () => {
    const dl = L("2026-03-04", "17:00");
    const input = mk(5, { tasks: [school("a", 60, { deadline: dl }), school("b", 45, { deadline: dl }), school("c", 45, { deadline: dl })] });
    const r = place(input);
    const tb = taskBlocks(r);
    expect(tb.some((b) => itemsOf(b).length > 0)).toBe(true);
    for (const b of tb) {
      expect(itemsOf(b).length).toBeGreaterThan(0);
      expect(ms(b.end)).toBeLessThanOrEqual(ms(dl));
    }
    expect(validate(r, input).filter((v) => v.code === "task-past-deadline")).toEqual([]);
  });
});
