import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput } from "@/lib/planner/place";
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

describe("finish: F4 night bound", () => {
  it("F4 nothing is placed inside the night bound, even with an all-day task block", () => {
    const r = place(mk({
      tasks: [{ ref: "t", title: "Essay", deadline: L(D, "23:59"), estimateMin: 600, priority: 3 }],
      taskBlocks: [{ kind: "task", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440 }],
    }));
    expect(r.blocks.length).toBeGreaterThan(0);
    expect(r.blocks.filter((b) => ms(b.start) < ms(L(D, "07:00")) || ms(b.end) > ms(L(D, "23:00")))).toEqual([]);
  });

});
