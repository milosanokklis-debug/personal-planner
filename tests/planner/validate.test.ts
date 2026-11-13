import { describe, expect, it } from "vitest";
import { place, validate } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, PlacedBlock } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();

function mk(days: number, over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, days), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10,
    ...over,
  };
}
const blk = (category: PlacedBlock["category"], d: string, from: string, to: string, ref?: string): PlacedBlock => ({
  category, title: ref ?? category, start: L(d, from), end: L(d, to), ref,
});
const res = (blocks: PlacedBlock[]): PlaceResult => ({ blocks, warnings: [], atRisk: [], cuts: [], softNeedsAnswer: [] });
const codes = (r: PlaceResult, i: PlaceInput) => validate(r, i).map((v) => v.code);
const D = "2026-03-02";
const lunchR = { ref: "lunch", kind: "meal", title: "Lunch", windowStart: "11:30", windowEnd: "14:00", minMin: 30 };

describe("AC-3.8 validator violations", () => {
  it("AC-3.8 reports overlapping blocks", () => {
    const v = validate(res([blk("fixed", D, "10:00", "11:00", "a"), blk("soft", D, "10:30", "11:30", "b"), blk("free", D, "12:00", "14:00")]), mk(1));
    expect(v.map((x) => x.code)).toContain("overlap");
    expect(v.find((x) => x.code === "overlap")).toMatchObject({ severity: "error" });
  });
  it("AC-3.8 does not report touching blocks as overlap", () => {
    expect(codes(res([blk("fixed", D, "10:00", "11:00", "a"), blk("soft", D, "11:00", "12:00", "b"), blk("free", D, "12:00", "14:00")]), mk(1))).not.toContain("overlap");
  });
  it("AC-3.8 reports a task block that ends after its deadline", () => {
    const i = mk(1, { tasks: [{ ref: "t", title: "t", deadline: L(D, "12:00"), estimateMin: 60, priority: 3 }] });
    const v = validate(res([blk("task", D, "11:30", "12:30", "t"), blk("free", D, "12:30", "13:30")]), i);
    expect(v.find((x) => x.code === "task-past-deadline")).toMatchObject({ ref: "t", severity: "error" });
  });
  it("AC-3.8 accepts a task block that ends before its deadline", () => {
    const i = mk(1, { tasks: [{ ref: "t", title: "t", deadline: L(D, "17:00"), estimateMin: 60, priority: 3 }] });
    expect(codes(res([blk("task", D, "10:00", "11:00", "t"), blk("free", D, "11:00", "12:00")]), i)).not.toContain("task-past-deadline");
  });
  it("AC-3.8 reports a routine missing on a day inside the window", () => {
    const i = mk(2, { routines: [lunchR] });
    const v = validate(res([blk("routine", D, "12:00", "12:30", "lunch"), blk("free", D, "13:00", "14:30")]), i);
    const miss = v.filter((x) => x.code === "routine-missing");
    expect(miss).toHaveLength(1);
    expect(miss[0]).toMatchObject({ ref: "lunch", date: addDays(D, 1), severity: "warning" });
  });
  it("AC-3.8 a routine shorter than its minimum counts as missing", () => {
    const i = mk(1, { routines: [lunchR] });
    expect(codes(res([blk("routine", D, "12:00", "12:10", "lunch"), blk("free", D, "13:00", "14:30")]), i)).toContain("routine-missing");
  });
  it("AC-3.8 reports a task block with no free block right after it", () => {
    const i = mk(1, { tasks: [{ ref: "t", title: "t", deadline: L("2026-03-05", "17:00"), estimateMin: 60, priority: 3 }] });
    const v = validate(res([blk("task", D, "10:00", "11:00", "t"), blk("fixed", D, "11:00", "12:00", "x"), blk("free", D, "13:00", "14:30")]), i);
    expect(v.find((x) => x.code === "no-free-after-task")).toMatchObject({ ref: "t", severity: "error" });
  });
  it("AC-3.8 a day below the free floor yields below-free-floor", () => {
    const v = validate(res([blk("fixed", D, "10:00", "11:00", "a"), blk("free", D, "12:00", "12:30")]), mk(1));
    expect(v.find((x) => x.code === "below-free-floor")).toMatchObject({ date: D, severity: "warning" });
  });
  it("AC-3.8 a day at or above the free floor has no below-free-floor", () => {
    expect(codes(res([blk("free", D, "12:00", "13:30")]), mk(1))).not.toContain("below-free-floor");
  });
});

describe("AC-3.8 validator accepts place() output", () => {
  const scenarios: Record<string, PlaceInput> = {
    "fixed + routines + tasks": mk(3, {
      fixed: [{ ref: "class", title: "Class", start: L("2026-03-03", "10:00"), end: L("2026-03-03", "11:00") }],
      routines: [
        lunchR,
        { ref: "sleep", kind: "sleep", title: "Sleep", windowStart: "22:00", windowEnd: "07:00", minMin: 420 },
      ],
      tasks: [
        { ref: "A", title: "A", deadline: L("2026-03-04", "17:00"), estimateMin: 120, priority: 3 },
        { ref: "B", title: "B", deadline: L("2026-03-04", "20:00"), estimateMin: 90, priority: 1 },
      ],
    }),
    "project in a busy week": mk(7, {
      fixed: Array.from({ length: 5 }, (_, n) => ({ ref: `w${n}`, title: "Work", start: L(addDays(D, n), "09:00"), end: L(addDays(D, n), "17:00") })),
      projects: [{ ref: "P", title: "P", deadline: L("2026-05-01", "17:00") }],
    }),
  };
  for (const [name, input] of Object.entries(scenarios)) {
    it(`AC-3.8 ${name}: place() output has no error violations`, () => {
      const r = place(input);
      expect(r.blocks.length).toBeGreaterThan(0);
      expect(validate(r, input).filter((v) => v.severity === "error")).toEqual([]);
    });
  }
});
