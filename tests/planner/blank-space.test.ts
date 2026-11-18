import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, PlaceTask, Routine } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const DAY1 = "2026-02-02"; // Monday; task_blocks.days uses 0=Sunday..6=Saturday (JS getDay)
const L = (d: string, time: string) => new Date(zonedToUtc(d, time, TZ)).toISOString();
/** Intended new inputs: taskBlocks mirrors task_blocks rows (camelCase), freeGoalMin the weekly free-time goal. */
export type TaskBlock = { kind: string; days: number[]; startMin: number; endMin: number; maxBlockMin?: number };
type Input = PlaceInput & { taskBlocks?: TaskBlock[]; freeGoalMin?: number };

function mk(nDays: number, over: Partial<Input> = {}): Input {
  return {
    window: { start: L(DAY1, "00:00"), end: L(addDays(DAY1, nDays), "00:00") },
    tz: TZ, now: L(DAY1, "00:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 0 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 0,
    ...over,
  };
}
const sleep: Routine = { ref: "routine:sleep", kind: "sleep", title: "Sleep", windowStart: "23:00", windowEnd: "07:00", minMin: 420, targetMin: 480, prefer: "23:00" };
const task = (i: number, est = 60, kind = "homework"): PlaceTask => ({ ref: `todo:${i}`, title: `Todo ${i}`, deadline: L(addDays(DAY1, 6), "20:00"), estimateMin: est, priority: 1, kind });
const mins = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;
const isWork = (b: { category: string }) => b.category === "task";
const run = (i: Input) => place(i as PlaceInput);

describe("blank space", () => {
  it("AC-3.1 a normal week writes no Free time / wellbeing / social / recovery blocks", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [task(1), task(2)], taskBlocks: [{ kind: "homework", days: [1, 2, 3, 4, 5], startMin: 900, endMin: 1080 }] }));
    const filler = r.blocks.filter((b) => /free time/i.test(b.title + (b.label ?? "")) || b.category === "free" || /wellbeing|social|recovery/i.test(`${b.label ?? ""} ${b.title}`));
    expect(r.blocks.filter(isWork).length).toBeGreaterThan(0);
    expect(filler).toEqual([]);
  });
});
