import { describe, expect, it } from "vitest";
import { place } from "@/lib/planner/place";
import type { PlaceInput, PlaceTask, Routine } from "@/lib/planner/place";
import { placementConfig } from "@/lib/planner/place/config";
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
const BLK = [{ kind: "homework", days: [1, 3], startMin: 900, endMin: 1080, maxBlockMin: 60 }]; // Mon+Wed 15:00-18:00
const ymd = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
const local = (iso: string) => { const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)); const g = (t: string) => p.find((x) => x.type === t)!.value; return { dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")), min: (+g("hour") % 24) * 60 + +g("minute") }; };

describe("task blocks", () => {
  it("AC-3.2 task work lands only inside a matching task block window", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [task(1), task(2)], taskBlocks: BLK }));
    const work = r.blocks.filter(isWork);
    expect(work.length).toBeGreaterThan(0);
    for (const b of work) {
      const s = local(b.start), e = local(b.end);
      expect(BLK[0].days).toContain(s.dow);
      expect(s.min).toBeGreaterThanOrEqual(900);
      expect(e.min).toBeLessThanOrEqual(1080);
    }
  });

  it("AC-3.2 a todo of a kind with no block is left unplaced and reported", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [task(1), task(9, 60, "chores")], taskBlocks: BLK }));
    expect(r.blocks.some((b) => JSON.stringify(b).includes("todo:9"))).toBe(false);
    expect(r.atRisk.some((a) => a.ref === "todo:9") || r.warnings.some((w) => w.ref === "todo:9" || w.text.includes("Todo 9"))).toBe(true);
  });

  it("AC-3.2 a todo with no room in its block is left unplaced and reported", () => {
    const tasks = [1, 2, 3, 4, 5].map((i) => task(i, 90)); // 450 min > 360 min of window
    const r = run(mk(7, { routines: [sleep], tasks, taskBlocks: BLK }));
    const got = new Map<string, number>();
    for (const b of r.blocks.filter(isWork)) {
      if (b.items?.length) for (const x of b.items) got.set(x.ref, (got.get(x.ref) ?? 0) + x.minutes);
      else if (b.ref) got.set(b.ref, (got.get(b.ref) ?? 0) + mins(b.start, b.end));
    }
    const short = tasks.filter((t) => (got.get(t.ref) ?? 0) < t.estimateMin);
    expect(short.length).toBeGreaterThan(0);
    for (const t of short) expect(r.atRisk.some((a) => a.ref === t.ref) || r.warnings.some((w) => w.ref === t.ref || w.text.includes(t.title))).toBe(true);
  });

  it("AC-3.2 a todo with no kind is eligible for the only block kind; a differing kind stays unplaced", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [{ ...task(1), kind: undefined }, task(2, 60, "reading")], taskBlocks: [{ kind: "homework", days: [1], startMin: 900, endMin: 1080 }] }));
    const placed = JSON.stringify(r.blocks);
    expect(placed).toContain("todo:1");
    expect(placed).not.toContain("todo:2");
    expect(r.atRisk.some((a) => a.ref === "todo:2") || r.warnings.some((w) => w.ref === "todo:2" || w.text.includes("Todo 2"))).toBe(true);
    for (const b of r.blocks.filter(isWork)) { const s = local(b.start); expect(s.dow).toBe(1); expect(s.min).toBeGreaterThanOrEqual(900); }
  });

  it("AC-3.3 work blocks respect max_block_min (60) and are 15 min apart", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [task(1, 120), task(2, 60)], taskBlocks: BLK }));
    const work = r.blocks.filter(isWork).sort((a, b) => a.start.localeCompare(b.start));
    expect(work.length).toBeGreaterThan(1);
    for (const b of work) expect(mins(b.start, b.end)).toBeLessThanOrEqual(60);
    for (let i = 1; i < work.length; i++) if (ymd(work[i].start) === ymd(work[i - 1].end)) expect(mins(work[i - 1].end, work[i].start)).toBeGreaterThanOrEqual(15);
  });

  it("AC-3.3 default cap is 90: a 90-min todo is one 90-min block, merged blocks stay within 90", () => {
    const one = run(mk(7, { routines: [sleep], tasks: [task(1, 90)], taskBlocks: [{ kind: "homework", days: [1], startMin: 900, endMin: 1200 }] }));
    const w1 = one.blocks.filter(isWork);
    expect(w1.length).toBe(1);
    expect(mins(w1[0].start, w1[0].end)).toBe(90);
    const r = run(mk(7, { routines: [sleep], tasks: [task(1, 45), task(2, 45), task(3, 45), task(4, 45)], taskBlocks: [{ kind: "homework", days: [1, 2, 3], startMin: 900, endMin: 1200 }] }));
    const work = r.blocks.filter(isWork);
    expect(work.length).toBeGreaterThan(0);
    for (const b of work) expect(mins(b.start, b.end)).toBeLessThanOrEqual(90);
  });

  it("AC-3.3 config.breakMin = 30 spaces same-day work blocks by >= 30", () => {
    const r = run(mk(7, { routines: [sleep], tasks: [task(1, 120), task(2, 60)], taskBlocks: BLK, config: { ...placementConfig(), breakMin: 30 } as PlaceInput["config"] }));
    const work = r.blocks.filter(isWork).sort((a, b) => a.start.localeCompare(b.start));
    expect(work.length).toBeGreaterThan(1);
    let same = 0;
    for (let i = 1; i < work.length; i++) if (ymd(work[i].start) === ymd(work[i - 1].end)) { same++; expect(mins(work[i - 1].end, work[i].start)).toBeGreaterThanOrEqual(30); }
    expect(same).toBeGreaterThan(0);
  });
});
