import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, Routine } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const DAY1 = "2026-02-02";
const L = (time: string) => new Date(zonedToUtc(DAY1, time, TZ)).toISOString();
const ms = (iso: string) => Date.parse(iso);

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
const one = (r: ReturnType<typeof place>, ref: string) => r.blocks.filter((b) => b.ref === ref);

describe("meals keep their order and spacing", () => {
  it("a widened lunch window never puts lunch before breakfast", () => {
    // Late wake (breakfast 09:00-10:30) and a shift 10:30-17:00; lunch's window was widened to 07:30-18:15.
    const r = place(mk({
      fixed: [{ ref: "shift", title: "Shift", start: L("10:30"), end: L("17:00") }],
      routines: [meal("breakfast", "09:00", "10:30", "09:30", 20, 30), meal("lunch", "07:30", "18:15", "12:30"), meal("dinner", "17:30", "21:15", "18:30")],
    }));
    const [b] = one(r, "routine:breakfast");
    const [l] = one(r, "routine:lunch");
    const [d] = one(r, "routine:dinner");
    expect(ms(l.start)).toBeGreaterThanOrEqual(ms(b.end));
    expect(ms(d.start)).toBeGreaterThanOrEqual(ms(l.end));
  });

  it("dinner starts at least mealGapMin after lunch ends when the window allows it", () => {
    const r = place(mk({
      fixed: [{ ref: "shift", title: "Shift", start: L("09:00"), end: L("17:00") }],
      routines: [meal("lunch", "07:30", "18:15", "12:30"), meal("dinner", "17:30", "22:15", "18:30")],
    }));
    const [l] = one(r, "routine:lunch");
    const [d] = one(r, "routine:dinner");
    expect(ms(d.start) - ms(l.end)).toBeGreaterThanOrEqual(90 * 60000);
  });

  it("a lunch slot near the preferred time beats a full-length slot hours later", () => {
    // 12:15-12:50 (35 min) is free near 12:30; the next 45-min slot is at 15:00.
    const r = place(mk({
      fixed: [
        { ref: "a", title: "Class A", start: L("11:30"), end: L("12:15") },
        { ref: "b", title: "Class B", start: L("12:50"), end: L("15:00") },
      ],
      routines: [meal("lunch", "11:30", "16:15", "12:30")],
    }));
    const [l] = one(r, "routine:lunch");
    expect(l.start).toBe(L("12:15"));
  });

  it("ordering is relaxed rather than dropping a meal when nothing else fits", () => {
    const r = place(mk({
      fixed: [{ ref: "x", title: "Event", start: L("12:30"), end: L("20:00") }],
      routines: [meal("lunch", "11:00", "12:30", "11:30"), meal("dinner", "11:00", "21:00", "18:30")],
    }));
    expect(one(r, "routine:lunch").length).toBe(1);
    expect(one(r, "routine:dinner").length).toBe(1);
    expect(r.warnings.filter((w) => w.code === "routine-short")).toEqual([]);
  });
});
