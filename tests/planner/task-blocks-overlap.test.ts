import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, PlaceTask } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const DAY1 = "2026-02-02"; // Monday
const L = (d: string, time: string) => new Date(zonedToUtc(d, time, TZ)).toISOString();
type TaskBlock = { kind: string; days: number[]; startMin: number; endMin: number; maxBlockMin?: number };
type Input = PlaceInput & { taskBlocks?: TaskBlock[] };

const mk = (over: Partial<Input> = {}): Input => ({
  window: { start: L(DAY1, "00:00"), end: L(addDays(DAY1, 7), "00:00") },
  tz: TZ, now: L(DAY1, "00:00"),
  frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
  profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 0 },
  priorityRank: {}, estimateRatios: {}, bufferMin: 0,
  ...over,
});
const task = (ref: string, title: string, est: number, kind?: string): PlaceTask => ({ ref, title, deadline: L(addDays(DAY1, 6), "20:00"), estimateMin: est, priority: 1, kind });
const mins = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;
const work = (i: Input) => (place(i as PlaceInput).blocks).filter((b) => b.category === "task").sort((a, b) => a.start.localeCompare(b.start));

describe("task blocks overlap", () => {
  it("AC-3.3 mixed-kind chunks are never flush: gap >= 15 min, or one merged block within both caps", () => {
    const w = work(mk({
      tasks: [task("todo:1", "Chores A", 60, "chores"), task("todo:2", "Job B", 30, "job")],
      taskBlocks: [
        { kind: "chores", days: [1], startMin: 900, endMin: 960, maxBlockMin: 60 },
        { kind: "job", days: [1], startMin: 900, endMin: 1080, maxBlockMin: 120 },
      ],
    }));
    expect(w.length).toBeGreaterThan(0);
    for (const b of w) expect(mins(b.start, b.end)).toBeLessThanOrEqual(120);
    if (w.length === 1) expect(mins(w[0].start, w[0].end)).toBeLessThanOrEqual(60);
    for (let i = 1; i < w.length; i++) expect(mins(w[i - 1].end, w[i].start)).toBeGreaterThanOrEqual(15);
  });

  it("AC-3.3 a block without maxBlockMin caps at 90 (chunkMax), not Infinity, when merged next to a capped one", () => {
    const w = work(mk({
      tasks: [task("todo:1", "Chores A", 60, "chores"), task("todo:2", "Job B", 120, "job")],
      taskBlocks: [
        { kind: "chores", days: [1], startMin: 900, endMin: 960, maxBlockMin: 60 },
        { kind: "job", days: [1], startMin: 900, endMin: 1200 },
      ],
    }));
    expect(w.length).toBeGreaterThan(0);
    for (const b of w) expect(mins(b.start, b.end)).toBeLessThanOrEqual(90);
    for (let i = 1; i < w.length; i++) expect(mins(w[i - 1].end, w[i].start)).toBeGreaterThanOrEqual(15);
  });
});
