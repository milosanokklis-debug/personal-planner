import { describe, expect, it } from "vitest";
import { place, placementConfig, validate } from "@/lib/planner/place";
import type { PlaceInput, PlaceTask } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const ms = (iso: string) => Date.parse(iso);

function mk(days: number, over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, days), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10,
    config: placementConfig({ blockTitleItems: 0 }),
    // Task work only lands in task blocks: one all-day block of kind "task" (cap 180) on every day.
    taskBlocks: [{ kind: "task", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 180 }],
    ...over,
  };
}
const task = (o: Partial<PlaceTask> & { ref: string }): PlaceTask => ({ title: o.ref, deadline: L("2026-03-06", "17:00"), estimateMin: 60, priority: 3, area: "school", ...o });

describe("short homework chunks join a block instead of standing alone", () => {
  it("a 20 min to-do lands right after another homework block of the day and merges with it", () => {
    const input = mk(5, {
      tasks: [
        task({ ref: "essay", estimateMin: 60, priority: 2, deadline: L("2026-03-04", "17:00") }),
        task({ ref: "quiz", estimateMin: 20, priority: 1 }),
      ],
    });
    const r = place(input);
    expect(validate(r, input).filter((v) => v.severity === "error")).toEqual([]);
    const tasks = r.blocks.filter((b) => b.category === "task");
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe("Homework time");
    expect(tasks[0].items?.map((i) => i.ref)).toEqual(["essay", "quiz"]);
    expect((ms(tasks[0].end) - ms(tasks[0].start)) / 60000).toBe(80);
  });

  it("a short chunk does not join a block of the other kind", () => {
    const input = mk(5, {
      tasks: [
        task({ ref: "essay", estimateMin: 60, priority: 2, deadline: L("2026-03-04", "17:00") }),
        task({ ref: "bills", estimateMin: 20, priority: 1, area: "admin" }),
      ],
    });
    const r = place(input);
    expect(validate(r, input).filter((v) => v.severity === "error")).toEqual([]);
    const tasks = r.blocks.filter((b) => b.category === "task");
    expect(tasks).toHaveLength(2);
  });
});
