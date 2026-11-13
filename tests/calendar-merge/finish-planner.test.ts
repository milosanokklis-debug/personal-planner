import { describe, expect, it } from "vitest";
import { place, validate } from "@/lib/planner/place";
import type { PlaceInput, PlacedBlock } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

// Calendar merge finish: F4 night bound is not free time. Pure placement, no model, no network.
const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const D = "2026-03-02";
const ms = (s: string) => Date.parse(s);

const mk = (over: Partial<PlaceInput> = {}): PlaceInput => ({
  window: { start: L(D, "00:00"), end: L(addDays(D, 1), "00:00") },
  tz: TZ,
  now: L(D, "00:00"),
  frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
  profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
  priorityRank: {}, estimateRatios: {}, bufferMin: 10,
  night: { start: "23:00", end: "07:00" },
  ...over,
});
// Day is busy 07:00-22:30; only 30 min of waking time is left, below the 60 min floor. The 8 h night is not free time.
const busyDay = () => mk({ fixed: [{ ref: "f", title: "All day class", start: L(D, "07:00"), end: L(D, "22:30") }] });

describe("finish: F4 night bound and free-time accounting", () => {
  it("F4 no free block is placed inside the night bound", () => {
    const r = place(mk());
    const night = (b: PlacedBlock) => ms(b.start) < ms(L(D, "07:00")) || ms(b.end) > ms(L(D, "23:00"));
    expect(r.blocks.filter((b) => b.category === "free" && night(b))).toEqual([]);
  });

  it("F4 a day with only 30 waking minutes free warns below-free-floor (the night is not counted)", () => {
    const input = busyDay();
    const r = place(input);
    expect(r.warnings.map((w) => w.code)).toContain("below-free-floor");
    expect(validate(r, input).filter((v) => v.code === "below-free-floor")).toHaveLength(1);
  });
});
