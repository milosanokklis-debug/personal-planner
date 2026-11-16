import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, Routine } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";
import { placementConfig } from "@/lib/planner/place/config";

const TZ = "America/New_York";
const DAY1 = "2026-02-02";
const L = (time: string) => new Date(zonedToUtc(DAY1, time, TZ)).toISOString();

function mk(over: Partial<PlaceInput> = {}): PlaceInput {
  return {
    window: { start: L("00:00"), end: new Date(zonedToUtc(addDays(DAY1, 1), "00:00", TZ)).toISOString() },
    tz: TZ, now: L("00:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 0 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 0,
    ...over,
  };
}

const meal = (k: string, ws: string, we: string, prefer: string, minMin = 30, targetMin = 45): Routine =>
  ({ ref: `routine:${k}`, kind: "meal", title: k[0].toUpperCase() + k.slice(1), windowStart: ws, windowEnd: we, minMin, targetMin, prefer });
const meals = [meal("breakfast", "08:00", "09:30", "08:30", 20, 30), meal("lunch", "07:30", "18:15", "12:30"), meal("dinner", "17:30", "21:15", "18:30")];

describe("long gaps between meals are warned about", () => {
  it("a shift over lunch gives a meal-gap warning naming the shift", () => {
    const r = place(mk({ fixed: [{ ref: "shift", title: "Shift", start: L("10:00"), end: L("17:00") }], routines: meals }));
    const gaps = r.warnings.filter((w) => w.code === "meal-gap");
    expect(gaps.length).toBe(1);
    expect(gaps[0].date).toBe(DAY1);
    expect(gaps[0].text).toContain('"Shift"');
    expect(gaps[0].text).toContain("breakfast");
    expect(gaps[0].text).toContain("lunch");
  });

  it("an ordinary day has no meal-gap warning", () => {
    const r = place(mk({ routines: meals }));
    expect(r.warnings.filter((w) => w.code === "meal-gap")).toEqual([]);
  });

  it("an ordinary lunch-to-dinner afternoon with a class is not a meal gap at the default threshold", () => {
    const r = place(mk({ fixed: [{ ref: "c", title: "Class", start: L("13:30"), end: L("16:30") }], routines: meals }));
    expect(r.warnings.filter((w) => w.code === "meal-gap")).toEqual([]);
  });

  it("the threshold comes from longMealGapMin", () => {
    const r = place(mk({ fixed: [{ ref: "c", title: "Class", start: L("13:30"), end: L("16:30") }], routines: meals, config: placementConfig({ longMealGapMin: 300 }) }));
    expect(r.warnings.filter((w) => w.code === "meal-gap").length).toBe(1);
  });

  it("a long gap with no long commitment in it is not warned about", () => {
    const r = place(mk({ routines: meals, config: placementConfig({ longMealGapMin: 120 }) }));
    expect(r.warnings.filter((w) => w.code === "meal-gap")).toEqual([]);
  });
});
