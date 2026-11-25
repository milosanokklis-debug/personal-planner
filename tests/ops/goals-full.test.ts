import { describe, expect, it } from "vitest";
import { planWeek, type PlanInput, type PlanTask } from "@/lib/ops/schedule";
import { validateGoals, type ScheduleGoals } from "@/lib/ops/goals-shape";

const TZ = "America/New_York";
const MON_9 = "2026-11-23T14:00:00.000Z"; // Monday 09:00 New York
const WEEK_END = Date.parse(MON_9) + 7 * 86_400_000;
const every = (start: string, end: string): ScheduleGoals["workingHours"] => ({
  mon: { start, end }, tue: { start, end }, wed: { start, end }, thu: { start, end }, fri: { start, end }, sat: { start, end }, sun: { start, end },
});
const goals = (over: Partial<ScheduleGoals> = {}): ScheduleGoals => ({
  workingHours: every("09:00", "17:00"), protected: [], dailyCeilingHours: 16, courseHours: [], sleep: null, latestBlockTime: null, ...over,
});
const input = (over: Partial<PlanInput> = {}): PlanInput => ({ now: new Date(MON_9), days: 7, tz: TZ, goals: goals(), tasks: [], jobs: [], busy: [], kept: [], ...over });
const mins = (b: { start: string; end: string }) => (Date.parse(b.end) - Date.parse(b.start)) / 60_000;
const hm = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const localMin = (iso: string) => { const t = hm(iso); return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); };
const bioTask = (id: string, estimate_min: number | null, due = "2026-11-29T22:00:00.000Z"): PlanTask => ({ id, title: `Bio ${id}`, due_at: due, estimate_min, course: "Bio" });

describe("full schedule goals", () => {
  it("AC-2.1 an old-shape goals object keeps its working hours and gets defaults for the new fields", () => {
    const old = {
      workingHours: { ...every("08:00", "12:00"), sat: null, sun: null },
      protected: [{ days: ["mon"], start: "10:00", end: "10:30" }],
      dailyCeilingHours: 3,
    };
    const v = validateGoals(old);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.value.workingHours.mon).toEqual({ start: "08:00", end: "12:00" });
    expect(v.value.workingHours.sat).toBeNull();
    expect(v.value.dailyCeilingHours).toBe(3);
    expect(v.value.courseHours).toEqual([]);
    expect(v.value.sleep).toBeNull();
    expect(v.value.latestBlockTime).toBeNull();
  });

  it("AC-2.2 no block overlaps a sleep window that crosses midnight", () => {
    const r = planWeek(input({
      goals: goals({ workingHours: every("06:00", "23:30"), sleep: { start: "23:00", end: "07:00" } }),
      tasks: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, due_at: "2026-11-29T23:00:00.000Z", estimate_min: 90 })),
    }));
    expect(r.blocks.length).toBeGreaterThan(10);
    for (const b of r.blocks) {
      const s = localMin(b.start);
      const e = s + mins(b);
      expect(s).toBeGreaterThanOrEqual(7 * 60);
      expect(e).toBeLessThanOrEqual(23 * 60);
    }
    // the planner did use early morning time, so the sleep end bound is what held it
    expect(r.blocks.some((b) => hm(b.start) === "07:00")).toBe(true);
  });

  it("AC-2.3 no block ends after the latest block time", () => {
    const r = planWeek(input({
      goals: goals({ latestBlockTime: "18:00", workingHours: every("09:00", "22:00") }),
      tasks: Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, due_at: "2026-11-29T23:00:00.000Z", estimate_min: 90 })),
    }));
    expect(r.blocks.length).toBeGreaterThan(5);
    for (const b of r.blocks) expect(localMin(b.start) + mins(b)).toBeLessThanOrEqual(18 * 60);
    expect(r.blocks.some((b) => localMin(b.start) + mins(b) > 17 * 60)).toBe(true);
  });

  it("AC-2.4 a 6 h/week course goal is met with study blocks when its tasks have no estimate", () => {
    const r = planWeek(input({ goals: goals({ courseHours: [{ course: "Bio", hoursPerWeek: 6 }] }), tasks: [bioTask("b1", null)] }));
    const bio = r.blocks.filter((b) => b.kind === "course");
    expect(bio.reduce((t, b) => t + mins(b), 0)).toBeGreaterThanOrEqual(360);
    for (const b of bio) {
      expect(b.title).toContain("Bio");
      expect(Date.parse(b.start)).toBeGreaterThanOrEqual(Date.parse(MON_9));
      expect(Date.parse(b.end)).toBeLessThanOrEqual(WEEK_END);
    }
    expect(r.goals).toEqual([expect.objectContaining({ course: "Bio", targetMin: 360, met: true })]);
    expect(r.goals[0].placedMin).toBeGreaterThanOrEqual(360);
  });

  it("AC-2.4 task blocks of the course count toward its goal; study blocks only top it up", () => {
    const r = planWeek(input({ goals: goals({ courseHours: [{ course: "bio", hoursPerWeek: 6 }] }), tasks: [bioTask("b1", 120)] }));
    const taskMin = r.blocks.filter((b) => b.kind === "task" && b.ref_id === "b1").reduce((t, b) => t + mins(b), 0);
    const studyMin = r.blocks.filter((b) => b.kind === "course").reduce((t, b) => t + mins(b), 0);
    expect(taskMin).toBe(120);
    expect(studyMin).toBe(240);
    expect(r.goals[0]).toMatchObject({ met: true, placedMin: 360 });
  });

  it("AC-2.5 a goal that cannot fit is reported not met, with the placed minutes and a free-time reason", () => {
    const wh = { mon: { start: "09:00", end: "10:00" }, tue: { start: "09:00", end: "10:00" }, wed: { start: "09:00", end: "10:00" }, thu: null, fri: null, sat: null, sun: null };
    const r = planWeek(input({ goals: goals({ workingHours: wh, courseHours: [{ course: "Bio", hoursPerWeek: 6 }] }) }));
    const g = r.goals[0];
    expect(g.met).toBe(false);
    expect(g.placedMin).toBe(180);
    expect(g.placedMin).toBe(r.blocks.filter((b) => b.kind === "course").reduce((t, b) => t + mins(b), 0));
    expect(g.reason).toMatch(/free time/i);
    expect(g.reason).toContain("180");
    expect(g.reason).toContain("360");
  });

  it("AC-2.5 the daily ceiling is named when it is the limit", () => {
    const r = planWeek(input({ goals: goals({ dailyCeilingHours: 0.5, courseHours: [{ course: "Bio", hoursPerWeek: 6 }] }) }));
    expect(r.goals[0].met).toBe(false);
    expect(r.goals[0].placedMin).toBeLessThan(360);
    expect(r.goals[0].reason).toMatch(/daily ceiling/i);
  });

  it("AC-2.6 bad new fields are refused with the field named", () => {
    const base = { workingHours: every("09:00", "17:00"), protected: [], dailyCeilingHours: 4 };
    const err = (over: Record<string, unknown>) => { const v = validateGoals({ ...base, ...over }); return v.ok ? null : v.error; };
    expect(err({ courseHours: [{ course: "Bio", hoursPerWeek: -1 }] })).toMatch(/courseHours/);
    expect(err({ courseHours: [{ course: "Bio", hoursPerWeek: 81 }] })).toMatch(/courseHours/);
    expect(err({ courseHours: [{ course: "", hoursPerWeek: 3 }] })).toMatch(/courseHours/);
    expect(err({ courseHours: [{ course: "Bio", hoursPerWeek: 3 }, { course: "bio", hoursPerWeek: 2 }] })).toMatch(/courseHours/);
    expect(err({ sleep: { start: "25:00", end: "07:00" } })).toMatch(/sleep/);
    expect(err({ sleep: { start: "07:00", end: "07:00" } })).toMatch(/sleep/);
    expect(err({ latestBlockTime: "7pm" })).toMatch(/latestBlockTime/);
    expect(err({ courseHours: [{ course: "Bio", hoursPerWeek: 6 }], sleep: { start: "23:00", end: "07:00" }, latestBlockTime: "21:00" })).toBeNull();
  });
});
