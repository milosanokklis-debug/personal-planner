import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, PlaceTask } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const DAY1 = "2026-02-02"; // Monday; task_blocks.days uses 0=Sunday..6=Saturday (JS getDay)
const L = (d: string, time: string) => new Date(zonedToUtc(d, time, TZ)).toISOString();
/** Intended new inputs: taskBlocks mirrors task_blocks rows (camelCase), freeGoalMin the weekly free-time goal. */
type TaskBlock = { kind: string; days: number[]; startMin: number; endMin: number; maxBlockMin?: number };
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
const task = (i: number, est = 60, kind = "homework"): PlaceTask => ({ ref: `todo:${i}`, title: `Todo ${i}`, deadline: L(addDays(DAY1, 6), "20:00"), estimateMin: est, priority: 1, kind });
const mins = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;
const isWork = (b: { category: string }) => b.category === "task";
const run = (i: Input) => place(i as PlaceInput);
const local = (iso: string) => { const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)); const g = (t: string) => p.find((x) => x.type === t)!.value; return { dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")), min: (+g("hour") % 24) * 60 + +g("minute") }; };


const frozenWork = (start: string, end: string) => ({ category: "task" as const, title: "Frozen", start: L(DAY1, start), end: L(DAY1, end), ref: "todo:F" });
const W = [{ kind: "homework", days: [1], startMin: 900, endMin: 1080, maxBlockMin: 90 }]; // Mon 15:00-18:00

describe("task blocks edge cases", () => {
  it("AC-3.3 a short chunk does not join a block when the break to the next work block would be under 15", () => {
    const r = run(mk(1, { tasks: [task(1, 60), task(2, 20)], taskBlocks: W, frozen: [frozenWork("16:30", "17:00")] }));
    const work = r.blocks.filter(isWork).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < work.length; i++) { const gap = mins(work[i - 1].end, work[i].start); expect(gap === 0 || gap >= 15).toBe(true); }
  });

  it("AC-3.3 a short chunk does not bridge into a frozen work block (merged run would pass the cap)", () => {
    const r = run(mk(1, { tasks: [task(1, 60), task(2, 20)], taskBlocks: W, frozen: [frozenWork("16:20", "17:20")] }));
    for (const b of r.blocks.filter(isWork)) expect(mins(b.start, b.end)).toBeLessThanOrEqual(90);
    expect(r.blocks.some((b) => b.ref === "todo:2" && b.end === L(DAY1, "16:20"))).toBe(false);
  });

  it("AC-3.3 a merged block never passes the window cap", () => {
    const r = run(mk(1, { tasks: [task(1, 45), task(2, 45), task(3, 45)], taskBlocks: [{ ...W[0], maxBlockMin: 60 }] }));
    for (const b of r.blocks.filter(isWork)) expect(mins(b.start, b.end)).toBeLessThanOrEqual(60);
  });

  it("AC-3.2 a window that crosses midnight is split: head the same day, tail the next", () => {
    const r = run(mk(2, { tasks: [task(1, 60), task(2, 60), task(3, 60), task(4, 60)], taskBlocks: [{ kind: "homework", days: [1], startMin: 1320, endMin: 120, maxBlockMin: 60 }] }));
    const work = r.blocks.filter(isWork);
    expect(work.some((b) => local(b.start).dow === 2)).toBe(true);
    for (const b of work) {
      const s = local(b.start), e = local(b.end);
      expect(s.dow === 1 ? s.min >= 1320 : s.dow === 2 && e.min <= 120 && e.min > 0).toBe(true);
    }
  });

  it("AC-3.3 a non-positive max_block_min still places (cap floor 5)", () => {
    const r = run(mk(1, { tasks: [task(1, 20)], taskBlocks: [{ ...W[0], maxBlockMin: 0 }] }));
    expect(r.blocks.some(isWork)).toBe(true);
  });
});
