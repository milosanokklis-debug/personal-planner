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

describe("weekly free-time goal", () => {
  it("AC-3.4 a dense week still leaves unscheduled waking time >= the goal, spread per day", () => {
    const GOAL = 1400;
    const tasks = Array.from({ length: 80 }, (_, i) => task(i, 90));
    const r = run(mk(7, { routines: [sleep], tasks, freeGoalMin: GOAL, taskBlocks: [{ kind: "homework", days: [0, 1, 2, 3, 4, 5, 6], startMin: 420, endMin: 1380 }] }));
    let total = 0;
    const workDays = new Set<string>();
    for (const b of r.blocks.filter(isWork)) workDays.add(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(b.start)));
    for (let d = 0; d < 7; d++) {
      const day = addDays(DAY1, d);
      const ds = Date.parse(L(day, "07:00")), de = Date.parse(L(day, "23:00"));
      const busy = r.blocks.map((b) => [Math.max(ds, Date.parse(b.start)), Math.min(de, Date.parse(b.end))]).filter(([a, b]) => b > a).reduce((s, [a, b]) => s + (b - a) / 60000, 0);
      const free = (de - ds) / 60000 - busy;
      total += free;
      if (busy > 0) expect(free).toBeGreaterThanOrEqual(Math.round(GOAL / 7));
    }
    expect(total).toBeGreaterThanOrEqual(GOAL);
    expect(workDays.size).toBeGreaterThanOrEqual(5);
  });
});
