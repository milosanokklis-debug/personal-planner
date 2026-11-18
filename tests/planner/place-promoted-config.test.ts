import { describe, expect, it } from "vitest";
import { DEFAULT_PLACEMENT_CONFIG, place, placementConfig } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, PlaceTask } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();

function mk(over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, 5), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10,
    // Task work only lands in task blocks: one all-day block of kind "task" (cap 180) on every day.
    taskBlocks: [{ kind: "task", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 180 }],
    ...over,
  };
}
const task = (o: Partial<PlaceTask> & { ref: string }): PlaceTask => ({ title: o.ref, deadline: L("2026-03-06", "17:00"), estimateMin: 60, priority: 3, ...o });
const school = (ref: string, estimateMin: number, o: Partial<PlaceTask> = {}) => task({ ref, estimateMin, area: "school", ...o });

const taskBlocks = (r: PlaceResult) => r.blocks.filter((b) => b.category === "task");

const hw = (cfg?: ReturnType<typeof placementConfig>) =>
  mk({ ...(cfg ? { config: cfg } : {}), tasks: [school("a", 60, { title: "Essay" }), school("b", 30, { title: "Maths" })] });

const LITERAL = { travelMin: 15, freeMin: 10, floorMin: 60, weeklyMin: 120, chunkMin: 45, chunkMax: 90, mergedMaxMin: 180, maxFreeMin: 240, freezeMs: 10800000, taskHorizonDays: 14, defaultEstimateMin: 45, mealGapMin: 90, longMealGapMin: 330, blockTitleItems: 3, breakMin: 15 };

describe("promoted placement config", () => {
  it("AC-2.1 DEFAULT_PLACEMENT_CONFIG is the full scored placement", () => {
    expect(DEFAULT_PLACEMENT_CONFIG).toEqual({
      travelMin: 15, freeMin: 10, floorMin: 60, weeklyMin: 120, chunkMin: 45, chunkMax: 90, mergedMaxMin: 180,
      maxFreeMin: 240, freezeMs: 10800000, taskHorizonDays: 14, defaultEstimateMin: 45, mealGapMin: 90,
      longMealGapMin: 330, blockTitleItems: 3, breakMin: 15,
    });
  });
  it("AC-2.2 place() with no config equals place() with the explicit default object", () => {
    expect(place(hw()).blocks).toEqual(place(hw(LITERAL)).blocks);
  });
  it("AC-2.3 merged homework block names its assignments by default, generic with blockTitleItems 0", () => {
    const titles = (r: PlaceResult) => taskBlocks(r).filter((b) => b.blockKey === "homework").map((b) => b.title);
    expect(titles(place(hw()))).toContain("Homework: Essay, Maths");
    expect(titles(place(hw(placementConfig({ blockTitleItems: 0 }))))).toEqual(["Homework time"]);
  });
  it("merged block title does not depend on input order or ref ids when jobs tie", () => {
    const names = ["Quiz prep", "Paper", "Lab report"];
    const title = (order: number[], refs: string[]) =>
      taskBlocks(place(mk({ tasks: order.map((i) => school(refs[i], 30, { title: names[i] })) }))).filter((b) => b.blockKey === "homework").map((b) => b.title);
    const base = title([0, 1, 2], ["r0", "r1", "r2"]);
    expect(base).toEqual(["Homework: Lab report, Paper, Quiz prep"]);
    for (const order of [[2, 1, 0], [1, 2, 0], [1, 0, 2]]) {
      expect(title(order, ["r0", "r1", "r2"])).toEqual(base);
      expect(title(order, ["z9", "a1", "m5"])).toEqual(base);
    }
  });
});
