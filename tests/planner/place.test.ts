import { describe, expect, it } from "vitest";
import { place, validate } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, PlacedBlock, Routine, PlaceTask } from "@/lib/planner/place";
import { addDays, localDate, zonedToUtc } from "@/lib/planner/slots";
import { placementConfig } from "@/lib/planner/place/config";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const ms = (iso: string) => Date.parse(iso);
const mins = (b: PlacedBlock) => (ms(b.end) - ms(b.start)) / 60000;
const hm = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const day = (iso: string) => localDate(ms(iso), TZ);

function mk(days: number, over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, days), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10,
    ...over,
  };
}
/** Merged task blocks are expanded back to one virtual block per chunk (item) so per-task assertions still see chunks. */
const chunksOf = (b: PlacedBlock): PlacedBlock[] => {
  if (!b.items) return [b];
  let t = ms(b.start);
  return b.items.map((i) => {
    const s = t;
    t += i.minutes * 60000;
    return { ...b, ref: i.ref, title: i.title, start: new Date(s).toISOString(), end: new Date(t).toISOString(), items: undefined };
  });
};
const refBlocks = (r: PlaceResult, ref: string) => r.blocks.flatMap(chunksOf).filter((b) => b.ref === ref).sort((a, b) => ms(a.start) - ms(b.start));
const total = (r: PlaceResult, ref: string) => refBlocks(r, ref).reduce((s, b) => s + mins(b), 0);
const overlapping = (a: PlacedBlock, b: PlacedBlock) => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
function expectNoOverlaps(r: PlaceResult) {
  const s = [...r.blocks].sort((a, b) => ms(a.start) - ms(b.start));
  for (let i = 1; i < s.length; i++) expect(ms(s[i].start), `${s[i - 1].title} vs ${s[i].title}`).toBeGreaterThanOrEqual(ms(s[i - 1].end));
}
const memo = <T,>(f: () => T) => {
  let v: T | undefined;
  return () => (v ??= f());
};
/** validate() on place() output: no severity "error" violations (warnings such as below-free-floor are allowed). */
function expectValid(r: PlaceResult, input: PlaceInput) {
  expect(validate(r, input).filter((v) => v.severity === "error")).toEqual([]);
}
const freeAfter = (m: number) => Math.max(10, Math.ceil(m / 4 / 5) * 5);
const task = (o: Partial<PlaceTask> & { ref: string }): PlaceTask => ({ title: o.ref, deadline: L("2026-03-06", "17:00"), estimateMin: 60, priority: 3, ...o });
const R = (o: Partial<Routine> & { ref: string }): Routine => ({ kind: "meal", title: o.ref, windowStart: "12:00", windowEnd: "13:00", minMin: 30, ...o });
const klass = { ref: "class", title: "Class", start: L("2026-03-03", "10:00"), end: L("2026-03-03", "11:00") };

describe("AC-3.1 placement order", () => {
  it("AC-3.1 flexible workout never overlaps a fixed class and is still placed", () => {
    const input = mk(7, { fixed: [klass], routines: [R({ ref: "gym", kind: "workout", windowStart: "09:00", windowEnd: "12:00", minMin: 45 })] });
    const r = place(input);
    expectValid(r, input);
    const gym = refBlocks(r, "gym").filter((b) => day(b.start) === "2026-03-03");
    expect(gym.length).toBeGreaterThan(0);
    const cls = r.blocks.find((b) => b.ref === "class")!;
    expect(cls).toBeDefined();
    for (const g of gym) expect(overlapping(g, cls)).toBe(false);
    expect(gym.reduce((s, b) => s + mins(b), 0)).toBeGreaterThanOrEqual(45);
  });

  it("AC-3.1 fixed and soft blocks keep their exact times and categories", () => {
    const soft = { ref: "club", title: "Club", start: L("2026-03-03", "14:00"), end: L("2026-03-03", "15:00") };
    const input = mk(2, { fixed: [klass], soft: [soft] });
    const r = place(input);
    expectValid(r, input);
    const c = r.blocks.find((b) => b.ref === "class")!;
    const k = r.blocks.find((b) => b.ref === "club")!;
    expect(c).toBeDefined();
    expect(k).toBeDefined();
    expect(c.category).toBe("fixed");
    expect([ms(c.start), ms(c.end)]).toEqual([ms(klass.start), ms(klass.end)]);
    expect(k.category).toBe("soft");
    expect([ms(k.start), ms(k.end)]).toEqual([ms(soft.start), ms(soft.end)]);
  });

  it("AC-3.1 soft colliding with fixed is not placed: soft-collision warning names it and it needs an answer", () => {
    const soft = { ref: "club", title: "Club", start: L("2026-03-03", "10:30"), end: L("2026-03-03", "11:30") };
    const r = place(mk(2, { fixed: [klass], soft: [soft] }));
    expect(r.warnings.some((w) => w.code === "soft-collision" && w.text.includes("Club"))).toBe(true);
    expect(r.softNeedsAnswer).toContain("club");
    expect(r.blocks.some((b) => b.ref === "club")).toBe(false);
    expect(r.blocks.find((b) => b.ref === "class")).toBeDefined();
    expectNoOverlaps(r);
  });

  it("AC-3.1 soft colliding with an earlier soft is not placed either", () => {
    const s1 = { ref: "s1", title: "First", start: L("2026-03-03", "14:00"), end: L("2026-03-03", "15:00") };
    const s2 = { ref: "s2", title: "Second", start: L("2026-03-03", "14:30"), end: L("2026-03-03", "15:30") };
    const r = place(mk(2, { soft: [s1, s2] }));
    expect(r.blocks.some((b) => b.ref === "s1")).toBe(true);
    expect(r.blocks.some((b) => b.ref === "s2")).toBe(false);
    expect(r.warnings.some((w) => w.code === "soft-collision" && w.text.includes("Second"))).toBe(true);
    expect(r.softNeedsAnswer).toContain("s2");
    expectNoOverlaps(r);
  });

  it("AC-3.1 a non-colliding soft is placed before a flexible workout; the workout moves", () => {
    const soft = { ref: "club", title: "Club", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:30") };
    const input = mk(2, { soft: [soft], routines: [R({ ref: "gym", kind: "workout", windowStart: "09:00", windowEnd: "12:00", minMin: 45 })] });
    const r = place(input);
    const k = r.blocks.find((b) => b.ref === "club")!;
    expect(k).toBeDefined();
    expect([ms(k.start), ms(k.end)]).toEqual([ms(soft.start), ms(soft.end)]);
    expect(r.softNeedsAnswer).not.toContain("club");
    const gym = refBlocks(r, "gym").filter((b) => day(b.start) === "2026-03-03");
    expect(gym.reduce((t, b) => t + mins(b), 0)).toBeGreaterThanOrEqual(45);
    for (const g of gym) expect(ms(g.start)).toBeGreaterThanOrEqual(ms(soft.end));
    expectNoOverlaps(r);
    expectValid(r, input);
  });
});

describe("AC-3.2 travel buffer", () => {
  const gapBlocks = (r: PlaceResult, from: string, to: string) =>
    r.blocks.filter((b) => !["a", "b"].includes(b.ref ?? "") && ms(b.start) < ms(to) && ms(b.end) > ms(from));
  it("AC-3.2 different non-empty locations keep a 15 min gap with nothing in it", () => {
    const a = { ref: "a", title: "A", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:15"), end: L("2026-03-03", "11:00"), location: "Gym" };
    const r = place(mk(2, { fixed: [a, b], routines: [R({ ref: "w", kind: "workout", windowStart: "09:00", windowEnd: "12:00", minMin: 45 })] }));
    expect(r.blocks.find((x) => x.ref === "a")).toBeDefined();
    expect(r.blocks.find((x) => x.ref === "b")).toBeDefined();
    expect(gapBlocks(r, a.end, b.start)).toEqual([]);
  });
  const lib = { ref: "a", title: "A", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
  const w30 = R({ ref: "w", kind: "workout", windowStart: "09:00", windowEnd: "12:00", minMin: 30 });
  it("AC-3.2 60 min gap, different locations: a flexible item stays out of the 15 min buffer on each side", () => {
    const b = { ref: "b", title: "B", start: L("2026-03-03", "11:00"), end: L("2026-03-03", "11:45"), location: "Gym" };
    const r = place(mk(2, { fixed: [lib, b], routines: [w30] }));
    const inGap = gapBlocks(r, lib.end, b.start);
    expect(inGap.length).toBeGreaterThan(0);
    for (const x of inGap) {
      expect(ms(x.start)).toBeGreaterThanOrEqual(ms(lib.end) + 15 * 60000);
      expect(ms(x.end)).toBeLessThanOrEqual(ms(b.start) - 15 * 60000);
    }
    expectNoOverlaps(r);
  });
  it("AC-3.2 60 min gap, same location: a flexible item stays out of the bufferMin on each side", () => {
    const b = { ref: "b", title: "B", start: L("2026-03-03", "11:00"), end: L("2026-03-03", "11:45"), location: "Library" };
    const r = place(mk(2, { fixed: [lib, b], routines: [w30], bufferMin: 10 }));
    const inGap = gapBlocks(r, lib.end, b.start);
    expect(inGap.length).toBeGreaterThan(0);
    for (const x of inGap) {
      expect(ms(x.start)).toBeGreaterThanOrEqual(ms(lib.end) + 10 * 60000);
      expect(ms(x.end)).toBeLessThanOrEqual(ms(b.start) - 10 * 60000);
    }
  });
  it("AC-3.2 different locations closer than 15 min produce a warning", () => {
    const a = { ref: "a", title: "A", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:05"), end: L("2026-03-03", "11:00"), location: "Gym" };
    const r = place(mk(2, { fixed: [a, b] }));
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it("AC-3.2 same location uses bufferMin (not 15)", () => {
    const a = { ref: "a", title: "A", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:10"), end: L("2026-03-03", "11:00"), location: "Library" };
    const r = place(mk(2, { fixed: [a, b], bufferMin: 10 }));
    expect(r.blocks.find((x) => x.ref === "b")).toBeDefined();
    expect(r.warnings).toEqual([]);
    expect(gapBlocks(r, a.end, b.start)).toEqual([]);
  });
});

describe("AC-3.3 routines", () => {
  const routines = [
    R({ ref: "lunch", windowStart: "11:30", windowEnd: "14:00", minMin: 30 }),
    R({ ref: "dinner", windowStart: "17:30", windowEnd: "20:30", minMin: 30 }),
    R({ ref: "sleep", kind: "sleep", windowStart: "22:00", windowEnd: "07:00", minMin: 420 }),
  ];
  const lunchFixed = { ref: "lab", title: "Lab", start: L("2026-03-03", "12:00"), end: L("2026-03-03", "12:45") };
  it("AC-3.3 each meal appears every day inside its window at >= minMin", () => {
    const input = mk(3, { routines, fixed: [lunchFixed] });
    const r = place(input);
    expectValid(r, input);
    for (const d of ["2026-03-02", "2026-03-03", "2026-03-04"]) {
      for (const [ref, from, to] of [["lunch", "11:30", "14:00"], ["dinner", "17:30", "20:30"]] as const) {
        const bs = refBlocks(r, ref).filter((b) => day(b.start) === d);
        expect(bs.length, `${ref} ${d}`).toBeGreaterThan(0);
        expect(bs.reduce((s, b) => s + mins(b), 0)).toBeGreaterThanOrEqual(30);
        for (const b of bs) {
          expect(ms(b.start)).toBeGreaterThanOrEqual(ms(L(d, from)));
          expect(ms(b.end)).toBeLessThanOrEqual(ms(L(d, to)));
        }
      }
    }
    expectNoOverlaps(r);
  });
  it("AC-3.3 sleep is placed each night inside its overnight window at >= 7 h", () => {
    const r = place(mk(4, { routines }));
    for (const d of ["2026-03-02", "2026-03-03", "2026-03-04"]) {
      const bs = refBlocks(r, "sleep").filter((b) => ms(b.start) >= ms(L(d, "22:00")) - 1 && ms(b.end) <= ms(L(addDays(d, 1), "07:00")));
      expect(bs.reduce((s, b) => s + mins(b), 0), d).toBeGreaterThanOrEqual(420);
    }
  });
  it("AC-3.3 nothing else is placed on top of sleep", () => {
    const r = place(mk(3, { routines, tasks: [task({ ref: "t", estimateMin: 240, deadline: L("2026-03-04", "17:00") })] }));
    expect(refBlocks(r, "sleep").length).toBeGreaterThan(0);
    expectNoOverlaps(r);
  });
});

describe("AC-3.4 tasks", () => {
  const tasks = [
    task({ ref: "A", estimateMin: 120, deadline: L("2026-03-06", "17:00"), priority: 3 }),
    task({ ref: "B", estimateMin: 90, deadline: L("2026-03-04", "17:00"), priority: 3 }),
    task({ ref: "C", estimateMin: 60, deadline: L("2026-03-08", "17:00"), priority: 1 }),
  ];
  const input = mk(7, { tasks });
  const run = memo(() => place(input));
  it("AC-3.4 earliest deadline first and every task fully placed", () => {
    const r = run();
    expectValid(r, input);
    expect(total(r, "A")).toBe(120);
    expect(total(r, "B")).toBe(90);
    expect(total(r, "C")).toBe(60);
    const first = (ref: string) => {
      expect(refBlocks(r, ref).length, ref).toBeGreaterThan(0);
      return ms(refBlocks(r, ref)[0].start);
    };
    expect(first("B")).toBeLessThan(first("A"));
    expect(first("A")).toBeLessThan(first("C"));
  });
  it("AC-3.4 chunks are 45-90 min and end by deadline minus one day", () => {
    const r = run();
    for (const t of tasks) {
      const bs = refBlocks(r, t.ref);
      expect(bs.length).toBeGreaterThan(0);
      for (const b of bs) {
        expect(b.category).toBe("task");
        expect(mins(b)).toBeGreaterThanOrEqual(45);
        expect(mins(b)).toBeLessThanOrEqual(90);
        expect(ms(b.end)).toBeLessThanOrEqual(ms(t.deadline) - 86400000);
      }
    }
  });
  it("AC-3.4 each chunk is followed by free time of 15 min/hour rounded up to 5 (min 10)", () => {
    const r = run();
    const chunks = r.blocks.filter((x) => x.category === "task");
    expect(chunks.length).toBeGreaterThan(0);
    for (const b of chunks) {
      const f = r.blocks.find((x) => x.category === "free" && ms(x.start) === ms(b.end));
      expect(f, `free after ${b.ref} ${b.start}`).toBeDefined();
      expect(mins(f!)).toBeGreaterThanOrEqual(freeAfter(mins(b)));
    }
  });
  it("AC-3.4 priority >= 2 tasks start in best hours", () => {
    const r = run();
    for (const ref of ["A", "B"]) {
      const bs = refBlocks(r, ref);
      expect(bs.length).toBeGreaterThan(0);
      const h = hm(bs[0].start);
      expect(h >= "09:00" && h < "12:00", `${ref} starts ${h}`).toBe(true);
    }
  });
  it("AC-3.4 estimateRatios scale total duration (1.5 x 120 = 180)", () => {
    const s = place(mk(7, { tasks: [task({ ref: "H", kind: "homework", estimateMin: 120 })], estimateRatios: { homework: 1.5 } }));
    expect(total(s, "H")).toBe(180);
  });
});

describe("AC-3.5 projects", () => {
  const busy = Array.from({ length: 5 }, (_, i) => ({ ref: `w${i}`, title: "Work", start: L(addDays("2026-03-02", i), "09:00"), end: L(addDays("2026-03-02", i), "17:00") }));
  const competing = [
    task({ ref: "c1", estimateMin: 120, deadline: L("2026-03-06", "17:00") }),
    task({ ref: "c2", estimateMin: 90, deadline: L("2026-03-05", "17:00") }),
    task({ ref: "c3", estimateMin: 60, deadline: L("2026-03-08", "17:00") }),
  ];
  const withDeadline = (days: number, extra: object = {}) => {
    const input = mk(7, { fixed: busy, tasks: competing, projects: [{ ref: "P", title: "P", deadline: L(addDays("2026-03-02", days), "17:00"), ...extra }] });
    const r = place(input);
    expectValid(r, input);
    return r;
  };
  it("AC-3.5 far deadline in a busy week still gets the default 120 min weekly minimum", () => {
    const r = withDeadline(60);
    expect(total(r, "P")).toBeGreaterThanOrEqual(120);
    expect(refBlocks(r, "P").every((b) => b.category === "project")).toBe(true);
  });
  it("AC-3.5 honours an explicit weeklyMinMin", () => {
    expect(total(withDeadline(60, { weeklyMinMin: 200 }), "P")).toBeGreaterThanOrEqual(200);
  });
  it("AC-3.5 x1.5 when deadline is within 30 days", () => {
    expect(total(withDeadline(28), "P")).toBeGreaterThanOrEqual(180);
  });
  it("AC-3.5 x2 when deadline is within 21 days", () => {
    expect(total(withDeadline(20), "P")).toBeGreaterThanOrEqual(240);
  });
  it("AC-3.5 within 14 days it is treated as a task before its deadline", () => {
    const bs = refBlocks(withDeadline(10), "P");
    expect(bs.length).toBeGreaterThan(0);
    expect(bs.every((b) => b.category === "task")).toBe(true);
  });
});

describe("AC-3.6 overfull week", () => {
  const packed = (): Partial<PlaceInput> => ({
    fixed: [{ ref: "day", title: "Day", start: L("2026-03-03", "00:00"), end: L("2026-03-03", "20:00") }],
    soft: [{ ref: "s1", title: "Soft", start: L("2026-03-03", "20:00"), end: L("2026-03-03", "20:30") }],
    routines: [R({ ref: "dinner", windowStart: "20:00", windowEnd: "23:00", minMin: 30, targetMin: 60 })],
    tasks: [task({ ref: "T", estimateMin: 60, deadline: L("2026-03-04", "00:00") })],
    projects: [{ ref: "P", title: "P", weeklyMinMin: 120 }],
  });
  // One evening (03-03, free from `from` to midnight) with the floor at 60 min and no travel margin.
  const D = "2026-03-03";
  const evening = (from: string, over: Partial<PlaceInput>): PlaceInput =>
    mk(1, {
      now: L(D, "00:00"), bufferMin: 0,
      profile: { bestHours: { start: "18:00", end: "24:00" }, freeFloorMin: 60 },
      fixed: [{ ref: "day", title: "Day", start: L(D, "00:00"), end: L(D, from) }],
      ...over,
    }, D);
  const two = ["T1", "T2"].map((ref) => task({ ref, estimateMin: 60, deadline: L("2026-03-04", "00:00") }));
  const rank = { free: 0, project: 1, routine: 2 } as const;
  const stagesOf = (r: PlaceResult) => new Set(r.cuts.map((c) => c.stage));
  const cutMin = (r: PlaceResult, stage: string, ref?: string) =>
    r.cuts.filter((c) => c.stage === stage && (ref === undefined || c.ref === ref)).reduce((s, c) => s + c.minutes, 0);
  const expectStageOrder = (r: PlaceResult) => {
    const st = r.cuts.map((c) => rank[c.stage]);
    expect(st).toEqual([...st].sort((x, y) => x - y));
  };
  const freeOn = (r: PlaceResult, date: string) =>
    r.blocks.filter((b) => b.category === "free" && day(b.start) === date).reduce((s, b) => s + mins(b), 0);
  const expectFloor = (r: PlaceResult, floor = 60) => expect(freeOn(r, D), "free minutes that day").toBeGreaterThanOrEqual(floor);
  const expectTrailingFree = (r: PlaceResult) => {
    const tasks = r.blocks.filter((b) => b.category === "task");
    expect(tasks.length).toBeGreaterThan(0);
    for (const t of tasks) {
      const f = r.blocks.find((b) => b.category === "free" && ms(b.start) === ms(t.end));
      expect(f, `free block after ${t.ref}`).toBeDefined();
      expect(mins(f!)).toBeGreaterThanOrEqual(10);
    }
  };
  const dinner = (target: number) => R({ ref: "dinner", windowStart: "19:00", windowEnd: "23:00", minMin: 30, targetMin: target });
  // Stage 1 only: 18:00-24:00 is 360 min; dinner 40 + tasks 2x60 + project 120 leaves 80 with full tails (2x15), 60 with 10-min tails.
  const stage1 = () => evening("18:00", {
    routines: [R({ ref: "dinner", windowStart: "18:00", windowEnd: "23:00", minMin: 30, targetMin: 40 })],
    tasks: two, projects: [{ ref: "P", title: "P", weeklyMinMin: 120 }],
  });
  const stage2 = () => evening("18:00", {
    routines: [R({ ref: "dinner", windowStart: "18:00", windowEnd: "23:00", minMin: 30, targetMin: 40 })],
    tasks: two, projects: [{ ref: "P", title: "P", deadline: L("2026-03-23", "17:00"), weeklyMinMin: 120 }],
  });
  const stage3 = () => evening("18:00", {
    routines: [R({ ref: "dinner", windowStart: "18:00", windowEnd: "23:00", minMin: 30, targetMin: 100 })],
    tasks: two, projects: [{ ref: "P", title: "P", deadline: L("2026-03-23", "17:00"), weeklyMinMin: 120 }],
  });
  it("AC-3.6 stage 1 only: free time is cut to the floor, no project or routine is cut", () => {
    const input = stage1();
    const r = place(input);
    expectValid(r, input);
    expect([...stagesOf(r)]).toEqual(["free"]);
    expectFloor(r);
    expect(total(r, "P")).toBe(120);
    expect(total(r, "dinner")).toBe(40);
    for (const t of two) expect(total(r, t.ref), t.ref).toBe(60);
    expectStageOrder(r);
  });
  it("AC-3.6 stage 2: project extra is cut only after free time is cut down to the floor; routines untouched", () => {
    const input = stage2();
    const r = place(input);
    expectValid(r, input);
    expect(stagesOf(r).has("free")).toBe(true);
    expect(stagesOf(r).has("project")).toBe(true);
    expect(stagesOf(r).has("routine")).toBe(false);
    expectFloor(r);
    expect(total(r, "P")).toBeGreaterThanOrEqual(120);
    expect(total(r, "P")).toBeLessThan(240);
    expect(total(r, "dinner")).toBe(40);
    expectStageOrder(r);
  });
  it("AC-3.6 stage 3: routines are cut only once project extra is already cut, never below their minimum", () => {
    const input = stage3();
    const r = place(input);
    expectValid(r, input);
    expect(stagesOf(r).has("routine")).toBe(true);
    expect(stagesOf(r).has("project")).toBe(true);
    expect(stagesOf(r).has("free")).toBe(true);
    expect(total(r, "P"), "project keeps its base minimum, extra is gone").toBe(120);
    expect(cutMin(r, "project", "P")).toBe(120);
    expect(total(r, "dinner")).toBeGreaterThanOrEqual(30);
    expect(total(r, "dinner")).toBeLessThan(100);
    expectFloor(r);
    expectStageOrder(r);
  });
  it("AC-3.6 R1 a project base minimum is met by cutting a routine down to its minimum, not skipped", () => {
    const input = evening("19:00", { routines: [dinner(240)], projects: [{ ref: "P", title: "P", weeklyMinMin: 120 }] });
    const r = place(input);
    expectValid(r, input);
    expect(total(r, "P")).toBeGreaterThanOrEqual(120);
    expect(total(r, "dinner")).toBeGreaterThanOrEqual(30);
    expect(total(r, "dinner")).toBeLessThan(240);
    expect(cutMin(r, "routine", "dinner")).toBeGreaterThan(0);
    expect(r.warnings.some((w) => w.code === "project-below-minimum")).toBe(false);
    expectFloor(r);
  });
  it("AC-3.6 R1 impossible base minimum: project-below-minimum warning, project still gets what fits", () => {
    const input = evening("20:00", {
      routines: [R({ ref: "dinner", windowStart: "20:00", windowEnd: "21:00", minMin: 30, targetMin: 60 })],
      projects: [{ ref: "P", title: "P", weeklyMinMin: 300 }],
    });
    const r = place(input);
    expect(r.warnings.some((w) => w.code === "project-below-minimum")).toBe(true);
    expect(total(r, "P")).toBeGreaterThan(0);
    expect(total(r, "P")).toBeLessThan(300);
    expect(total(r, "dinner")).toBeGreaterThanOrEqual(30);
    expectFloor(r);
    expectNoOverlaps(r);
  });
  it("AC-3.6 R2 a task that only fits by breaching the floor is atRisk with a warning; free stays >= floor", () => {
    const input = evening("22:00", { tasks: [task({ ref: "T", estimateMin: 90, deadline: L("2026-03-04", "00:00") })] });
    const r = place(input);
    expect(r.atRisk.map((a) => a.ref)).toContain("T");
    expect(r.warnings.some((w) => w.code === "deadline-at-risk")).toBe(true);
    expect(total(r, "T")).toBe(0);
    expectFloor(r);
    expect(r.warnings.some((w) => w.code === "below-free-floor")).toBe(false);
  });
  it("AC-3.6 R2 every task block keeps a trailing free block of >= 10 min and the floor holds in all overflow cases", () => {
    for (const [name, make] of [["stage1", stage1], ["stage2", stage2], ["stage3", stage3]] as const) {
      const r = place(make());
      expectTrailingFree(r);
      expect(freeOn(r, D), name).toBeGreaterThanOrEqual(60);
    }
  });
  it("AC-3.6 a mildly overfull week cuts free time above the floor first and leaves routines alone", () => {
    const tasks = ["T1", "T2", "T3"].map((ref) => task({ ref, estimateMin: 90, deadline: L("2026-03-04", "00:00") }));
    const input = mk(1, {
      now: L("2026-03-03", "00:00"),
      bufferMin: 0,
      profile: { bestHours: { start: "18:00", end: "24:00" }, freeFloorMin: 30 },
      fixed: [{ ref: "day", title: "Day", start: L("2026-03-03", "00:00"), end: L("2026-03-03", "18:00") }],
      routines: [R({ ref: "dinner", windowStart: "18:00", windowEnd: "23:00", minMin: 30, targetMin: 40 })],
      tasks,
    }, "2026-03-03");
    const r = place(input);
    expect(r.cuts.some((c) => c.stage === "free")).toBe(true);
    expect(r.cuts.some((c) => c.stage === "routine")).toBe(false);
    expect(total(r, "dinner")).toBeGreaterThanOrEqual(40);
    for (const t of tasks) expect(total(r, t.ref), t.ref).toBe(90);
    expectValid(r, input);
  });
  it("AC-3.6 soft items are never cut: they stay placed and go to softNeedsAnswer", () => {
    const r = place(mk(1, packed(), "2026-03-03"));
    expect(r.softNeedsAnswer).toContain("s1");
    expect(r.blocks.some((b) => b.ref === "s1" && b.category === "soft")).toBe(true);
    expect(r.cuts.some((c) => c.ref === "s1")).toBe(false);
    expectNoOverlaps(r);
  });
  it("AC-3.6 unplaceable task is atRisk with a warning and no overlaps", () => {
    const r = place(mk(1, {
      fixed: [{ ref: "day", title: "Day", start: L("2026-03-02", "00:00"), end: L("2026-03-02", "23:30") }],
      tasks: [task({ ref: "big", estimateMin: 300, deadline: L("2026-03-03", "00:00") })],
    }));
    const risk = r.atRisk.find((a) => a.ref === "big");
    expect(risk).toBeDefined();
    expect(ms(risk!.deadline)).toBe(ms(L("2026-03-03", "00:00")));
    expect(r.warnings.length).toBeGreaterThan(0);
    expectNoOverlaps(r);
    expect(r.blocks.find((b) => b.ref === "day")).toBeDefined();
  });
});

describe("AC-3.7 frozen and periods", () => {
  it("AC-3.7 frozen sessions are kept exactly and nothing overlaps them", () => {
    const frozen = [{ category: "task" as const, title: "Locked work", start: L("2026-03-02", "10:00"), end: L("2026-03-02", "11:30"), ref: "fz" }];
    const input = mk(2, { frozen, tasks: [task({ ref: "t", estimateMin: 240, deadline: L("2026-03-04", "17:00") })], routines: [R({ ref: "w", kind: "workout", windowStart: "09:00", windowEnd: "13:00", minMin: 45 })] });
    const r = place(input);
    expectValid(r, input);
    const fz = r.blocks.find((b) => b.ref === "fz")!;
    expect(fz).toBeDefined();
    expect(fz.category).toBe("task");
    expect([ms(fz.start), ms(fz.end)]).toEqual([ms(frozen[0].start), ms(frozen[0].end)]);
    expect(r.blocks.filter((b) => b.ref === "fz")).toHaveLength(1);
    expectNoOverlaps(r);
  });
  const allDay = (d: string) => ({ ref: `x${d}`, title: "Away", start: L(d, "00:00"), end: L(addDays(d, 1), "00:00") });
  it("AC-3.7 holiday: school task is not placed on holiday days when due later than 2 days", () => {
    // The holiday covers the earliest free days, so an engine that ignores it would place the task there.
    const r = place(mk(5, { periods: [{ kind: "holiday", start: "2026-03-02", end: "2026-03-03" }], tasks: [task({ ref: "s", area: "school", estimateMin: 120, deadline: L("2026-03-08", "17:00") })] }));
    expect(total(r, "s")).toBe(120);
    expect(refBlocks(r, "s").some((b) => ["2026-03-02", "2026-03-03"].includes(day(b.start)))).toBe(false);
  });
  it("AC-3.7 holiday: school task due within 2 days may still be placed that day", () => {
    const r = place(mk(4, { fixed: [allDay("2026-03-02"), allDay("2026-03-03")], periods: [{ kind: "holiday", start: "2026-03-04", end: "2026-03-04" }], tasks: [task({ ref: "s", area: "school", estimateMin: 60, deadline: L("2026-03-05", "17:00") })] }));
    expect(total(r, "s")).toBe(60);
    expect(refBlocks(r, "s").every((b) => day(b.start) === "2026-03-04")).toBe(true);
  });
  it("AC-3.7 holiday does not block non-school tasks", () => {
    const r = place(mk(4, { fixed: [allDay("2026-03-02"), allDay("2026-03-03")], periods: [{ kind: "holiday", start: "2026-03-04", end: "2026-03-04" }], tasks: [task({ ref: "n", area: "home", estimateMin: 60, deadline: L("2026-03-06", "17:00") })] }));
    expect(refBlocks(r, "n").some((b) => day(b.start) === "2026-03-04")).toBe(true);
  });
  it("AC-3.7 finals: project minimums are suspended", () => {
    const projects = [{ ref: "P", title: "P", deadline: L("2026-05-01", "17:00") }];
    const r = place(mk(7, { projects, periods: [{ kind: "finals", start: "2026-03-02", end: "2026-03-08" }] }));
    expect(total(r, "P")).toBe(0);
    expect(total(place(mk(7, { projects })), "P")).toBeGreaterThanOrEqual(120);
  });
});

describe("AC-3.9 DST", () => {
  const lunch = R({ ref: "lunch", windowStart: "12:00", windowEnd: "12:30", minMin: 30 });
  const sleep = R({ ref: "sleep", kind: "sleep", windowStart: "22:00", windowEnd: "07:00", minMin: 420 });
  const cases = [
    { label: "fall back 2026-11-01 (25h day)", start: "2026-10-31", from: "01:30", to: "02:15", hours: 25 },
    { label: "spring forward 2026-03-08 (23h day)", start: "2026-03-07", from: "09:30", to: "10:15", hours: 23 },
  ] as const;
  for (const { label, start, from, to, hours } of cases) {
    const dstDay = addDays(start, 1);
    const fixedItem = { ref: "c", title: "C", start: L(dstDay, from), end: L(dstDay, to) };
    const run = memo(() => {
      const input = mk(3, { routines: [lunch, sleep], fixed: [fixedItem] }, start);
      return { input, r: place(input) };
    });
    it(`AC-3.9 ${label}: the DST local day really is ${hours}h`, () => {
      expect((ms(L(addDays(dstDay, 1), "00:00")) - ms(L(dstDay, "00:00"))) / 3600000).toBe(hours);
    });
    it(`AC-3.9 ${label}: lunch lands at 12:00 local every day`, () => {
      const { r } = run();
      for (let i = 0; i < 3; i++) {
        const d = addDays(start, i);
        const b = refBlocks(r, "lunch").find((x) => day(x.start) === d);
        expect(b, d).toBeDefined();
        expect(hm(b!.start)).toBe("12:00");
        expect(mins(b!)).toBeGreaterThanOrEqual(30);
      }
    });
    it(`AC-3.9 ${label}: a fixed item after the shift keeps its exact instants and wall-clock time`, () => {
      const c = run().r.blocks.find((b) => b.ref === "c")!;
      expect(c).toBeDefined();
      expect([ms(c.start), ms(c.end)]).toEqual([ms(fixedItem.start), ms(fixedItem.end)]);
      expect(hm(c.start)).toBe(from);
    });
    it(`AC-3.9 ${label}: the DST night's sleep is >= 7 h and inside its local window`, () => {
      const { r } = run();
      const bs = refBlocks(r, "sleep").filter((b) => ms(b.start) >= ms(L(start, "22:00")) && ms(b.end) <= ms(L(dstDay, "07:00")));
      expect(bs.reduce((s, b) => s + mins(b), 0)).toBeGreaterThanOrEqual(420);
      for (const b of bs) expect(hm(b.start) >= "22:00" || hm(b.start) <= "07:00").toBe(true);
    });
    it(`AC-3.9 ${label}: blocks stay inside the window with no overlaps`, () => {
      const { input, r } = run();
      expect(r.blocks.length).toBeGreaterThan(0);
      for (const b of r.blocks) {
        expect(ms(b.start)).toBeGreaterThanOrEqual(ms(L(start, "00:00")));
        expect(ms(b.end)).toBeLessThanOrEqual(ms(L(addDays(start, 3), "00:00")));
      }
      expectNoOverlaps(r);
      expectValid(r, input);
    });
    it(`AC-3.9 ${label}: a priority task on that day lands in its local day, starting in best hours`, () => {
      const r = place(mk(1, { tasks: [task({ ref: "t", estimateMin: 90, deadline: L(addDays(dstDay, 1), "17:00") })] }, dstDay));
      expect(total(r, "t")).toBe(90);
      for (const b of refBlocks(r, "t")) expect(day(b.start)).toBe(dstDay);
      const h = hm(refBlocks(r, "t")[0].start);
      expect(h >= "09:00" && h < "12:00", `starts ${h}`).toBe(true);
    });
  }
});

describe("step 3 verifier defects", () => {
  const frozenClass = (date: string, from: string, to: string) => ({
    category: "fixed" as const, title: "Frozen class", ref: "fc", start: L(date, from), end: L(date, to),
  });

  it("defect 1: a frozen fixed session gets the bufferMin gap before the next task", () => {
    const input = mk(2, {
      frozen: [frozenClass("2026-03-03", "08:00", "09:00")],
      tasks: [task({ ref: "t", estimateMin: 60, deadline: L("2026-03-05", "17:00") })],
    }, "2026-03-03");
    const r = place(input);
    const t = refBlocks(r, "t")[0];
    expect(t).toBeDefined();
    expect(ms(t.start)).toBeGreaterThanOrEqual(ms(L("2026-03-03", "09:10")));
  });

  it("defect 1: a frozen session also keeps the bufferMin gap on its leading side", () => {
    const input = mk(2, {
      frozen: [frozenClass("2026-03-03", "10:00", "11:00")],
      tasks: [task({ ref: "t", estimateMin: 60, deadline: L("2026-03-05", "17:00") })],
    }, "2026-03-03");
    const t = refBlocks(place(input), "t")[0];
    expect(ms(t.end) <= ms(L("2026-03-03", "09:50")) || ms(t.start) >= ms(L("2026-03-03", "11:10"))).toBe(true);
  });

  it("defect 2: a fixed item whose ref is frozen still warns travel-buffer against a neighbour elsewhere", () => {
    const a = { ref: "fc", title: "Frozen class", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:05"), end: L("2026-03-03", "11:00"), location: "Gym" };
    const r = place(mk(2, { frozen: [frozenClass("2026-03-03", "09:00", "10:00")], fixed: [a, b] }));
    expect(r.warnings.some((w) => w.code === "travel-buffer")).toBe(true);
  });

  it("defect 2: a frozen fixed item keeps 15 min of travel free before a different-location neighbour", () => {
    const a = { ref: "fc", title: "Frozen class", start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"), location: "Library" };
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:20"), end: L("2026-03-03", "11:00"), location: "Gym" };
    const input = mk(2, {
      frozen: [frozenClass("2026-03-03", "09:00", "10:00")], fixed: [a, b],
      tasks: [task({ ref: "t", estimateMin: 15, priority: 1, deadline: L("2026-03-05", "17:00") })],
    });
    const r = place(input);
    const gap = r.blocks.filter((x) => !["fc", "b"].includes(x.ref ?? "") && x.category !== "free" && ms(x.start) < ms(b.start) && ms(x.end) > ms(a.end));
    expect(gap).toEqual([]);
  });

  it("AC-5.1 a frozen soft session keeps its location for travel buffers (FrozenSession carries location)", () => {
    const frozen = [{
      category: "soft" as const, title: "Frozen club", ref: "fs", location: "Library",
      start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"),
    }] as unknown as PlaceInput["frozen"];
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:05"), end: L("2026-03-03", "11:00"), location: "Gym" };
    const r = place(mk(2, { frozen, fixed: [b] }));
    expect(r.warnings.some((w) => w.code === "travel-buffer")).toBe(true);
  });

  it("AC-5.1 a frozen soft session at the same location produces no travel-buffer warning", () => {
    const frozen = [{
      category: "soft" as const, title: "Frozen club", ref: "fs", location: "Gym",
      start: L("2026-03-03", "09:00"), end: L("2026-03-03", "10:00"),
    }] as unknown as PlaceInput["frozen"];
    const b = { ref: "b", title: "B", start: L("2026-03-03", "10:05"), end: L("2026-03-03", "11:00"), location: "Gym" };
    expect(place(mk(2, { frozen, fixed: [b] })).warnings.some((w) => w.code === "travel-buffer")).toBe(false);
  });

  it("defect 3: deadline minus one day is a local calendar day across spring-forward (2026-03-08)", () => {
    // Deadline Mar 8 10:30 EDT. Correct limit Mar 7 10:30 EST fits a 09:00-10:00 best-hours slot; a fixed 24h gives 09:30 EST and pushes it to 08:00.
    const input = mk(3, { tasks: [task({ ref: "t", estimateMin: 60, deadline: L("2026-03-08", "10:30") })] }, "2026-03-07");
    const t = refBlocks(place(input), "t")[0];
    expect(t).toBeDefined();
    expect(day(t.start)).toBe("2026-03-07");
    expect(hm(t.start)).toBe("09:00");
  });

  it("defect 3: deadline minus one day is a local calendar day across fall-back (2026-11-01)", () => {
    // Deadline Nov 1 09:30 EST. Correct limit Oct 31 09:30 EDT (best-hours slot ends 10:00, too late, so 08:00); a fixed 24h gives 10:30 EDT and wrongly allows 09:00.
    const input = mk(3, { tasks: [task({ ref: "t", estimateMin: 60, deadline: L("2026-11-01", "09:30") })] }, "2026-10-31");
    const t = refBlocks(place(input), "t")[0];
    expect(t).toBeDefined();
    expect(day(t.start)).toBe("2026-10-31");
    expect(hm(t.start)).toBe("08:00");
  });
});

describe("step 3 guards", () => {
  it("guard maintenance: a maintenance task is kept outside best hours", () => {
    const r = place(mk(5, { tasks: [task({ ref: "m", maintenance: true, estimateMin: 60 })] }));
    const m = refBlocks(r, "m");
    expect(m.length).toBeGreaterThan(0);
    for (const b of m) {
      const h = hm(b.start);
      expect(h < "09:00" || h >= "12:00", `starts ${h}`).toBe(true);
    }
  });

  it("guard perWeek: a 3x/week routine lands on exactly 3 distinct days, spread out", () => {
    const r = place(mk(7, { routines: [R({ ref: "gym", kind: "workout", windowStart: "17:00", windowEnd: "19:00", minMin: 45, perWeek: 3 })] }));
    const days = [...new Set(refBlocks(r, "gym").map((b) => day(b.start)))].sort();
    expect(days.length).toBe(3);
    expect(days).not.toEqual(["2026-03-02", "2026-03-03", "2026-03-04"]);
  });

  it("guard priorityRank: same deadline and priority, the lower rank is placed first", () => {
    const r = place(mk(5, {
      tasks: [task({ ref: "a", estimateMin: 60 }), task({ ref: "b", estimateMin: 60 })],
      priorityRank: { a: 2, b: 1 },
    }));
    expect(ms(refBlocks(r, "b")[0].start)).toBeLessThan(ms(refBlocks(r, "a")[0].start));
  });

  it("guard frozen credit: frozen minutes count toward a task estimate", () => {
    const input = mk(5, {
      frozen: [{ category: "task", title: "t", ref: "t", start: L("2026-03-02", "09:00"), end: L("2026-03-02", "10:00") }],
      tasks: [task({ ref: "t", estimateMin: 120 })],
    });
    expect(total(place(input), "t")).toBe(120);
  });

  it("guard frozen credit: frozen minutes count toward a routine's daily minimum", () => {
    const input = mk(2, {
      frozen: [{ category: "routine", title: "gym", ref: "gym", start: L("2026-03-03", "12:00"), end: L("2026-03-03", "12:45") }],
      routines: [R({ ref: "gym", kind: "workout", windowStart: "11:00", windowEnd: "14:00", minMin: 45 })],
    });
    const r = place(input);
    expect(refBlocks(r, "gym").filter((b) => day(b.start) === "2026-03-03").reduce((s, b) => s + mins(b), 0)).toBe(45);
  });

  it("guard frozen credit: frozen minutes count toward a project's weekly minimum", () => {
    const input = mk(7, {
      frozen: [{ category: "project", title: "P", ref: "P", start: L("2026-03-02", "13:00"), end: L("2026-03-02", "15:00") }],
      projects: [{ ref: "P", title: "P", weeklyMinMin: 120 }],
    });
    const r = place(input);
    expect(total(r, "P")).toBe(120);
    expect(r.warnings.some((w) => w.code === "project-below-minimum")).toBe(false);
  });
});

describe("task horizon from config", () => {
  // A project due in 25 days: outside the default 14-day horizon it is a weekly project (x1.5 = 180 min);
  // inside a 30-day configured horizon it is scheduled like a task (2 x weekly = 240 min).
  const proj = { ref: "P", title: "P", deadline: L("2026-03-27", "17:00"), weeklyMinMin: 120 };
  it("uses the default 14-day horizon", () => {
    const r = place(mk(7, { projects: [proj] }));
    expect(total(r, "P")).toBe(180);
    expect(refBlocks(r, "P").every((b) => b.category === "project")).toBe(true);
  });
  it("honours config.taskHorizonDays", () => {
    const r = place(mk(7, { projects: [proj], config: placementConfig({ taskHorizonDays: 30 }) }));
    expect(total(r, "P")).toBe(240);
    expect(refBlocks(r, "P").every((b) => b.category === "task")).toBe(true);
  });
});
