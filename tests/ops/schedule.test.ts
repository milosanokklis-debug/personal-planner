import { describe, expect, it } from "vitest";
import { planWeek, type PlanInput } from "@/lib/ops/schedule";
import type { ScheduleGoals } from "@/lib/ops/goals-shape";

const TZ = "America/New_York";
const allDays = (start: string, end: string): ScheduleGoals["workingHours"] => ({
  mon: { start, end }, tue: { start, end }, wed: { start, end }, thu: { start, end }, fri: { start, end }, sat: { start, end }, sun: { start, end },
});
const goals = (over: Partial<ScheduleGoals> = {}): ScheduleGoals => ({ workingHours: allDays("09:00", "17:00"), protected: [], dailyCeilingHours: 16, ...over });

// Monday 2026-11-23 09:00 in New York (EST, UTC-5)
const MON_9 = "2026-11-23T14:00:00.000Z";
const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  now: new Date(MON_9), days: 7, tz: TZ, goals: goals(), tasks: [], jobs: [], busy: [], kept: [], ...over,
});
const task = (id: string, due_at: string | null, estimate_min: number | null) => ({ id, title: `Task ${id}`, due_at, estimate_min });
const mins = (b: { start: string; end: string }) => (Date.parse(b.end) - Date.parse(b.start)) / 60_000;
const local = (iso: string) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hm: `${g("hour")}:${g("minute")}` };
};
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

describe("planWeek", () => {
  it("AC-7.1 uses only tasks with due_at and estimate_min, earliest due first", () => {
    const r = planWeek(input({
      tasks: [
        task("A", "2026-11-27T22:00:00.000Z", 60),
        task("B", "2026-11-25T22:00:00.000Z", 60),
        task("C", null, 60),
        task("D", "2026-11-26T22:00:00.000Z", null),
      ],
    }));
    expect([...new Set(r.blocks.map((b) => b.ref_id))].sort()).toEqual(["A", "B"]);
    expect(r.blocks[0]).toMatchObject({ kind: "task", ref_id: "B", start: MON_9 });
    const firstA = r.blocks.find((b) => b.ref_id === "A")!;
    expect(Date.parse(firstA.start)).toBeGreaterThanOrEqual(Date.parse(r.blocks.find((b) => b.ref_id === "B")!.end));
  });

  it("AC-7.2 cuts a 200-minute task into chunks of 90 minutes or less that add up to 200", () => {
    const r = planWeek(input({ tasks: [task("T", "2026-11-29T22:00:00.000Z", 200)] }));
    expect(r.blocks.length).toBeGreaterThanOrEqual(3);
    expect(r.blocks.every((b) => mins(b) <= 90 && mins(b) > 0)).toBe(true);
    expect(r.blocks.reduce((t, b) => t + mins(b), 0)).toBe(200);
    expect(r.unplaced).toEqual([]);
  });

  it("AC-7.3 keeps every chunk inside working hours in the user's time zone, across the DST change", () => {
    // Friday 2026-10-30 09:00 EDT; clocks fall back on Sunday 2026-11-01
    const r = planWeek(input({
      now: new Date("2026-10-30T13:00:00.000Z"),
      goals: goals({ workingHours: { ...allDays("09:00", "17:00"), sat: { start: "10:00", end: "14:00" } } }),
      tasks: [task("BIG", "2026-11-07T03:00:00.000Z", 3000)],
    }));
    expect(r.blocks.length).toBeGreaterThan(20);
    const dates = new Set<string>();
    for (const b of r.blocks) {
      const s = local(b.start);
      const e = local(b.end);
      dates.add(s.date);
      expect(e.date).toBe(s.date);
      const sat = new Date(`${s.date}T12:00:00Z`).getUTCDay() === 6;
      expect(s.hm >= (sat ? "10:00" : "09:00")).toBe(true);
      expect(e.hm <= (sat ? "14:00" : "17:00")).toBe(true);
    }
    expect(dates.has("2026-11-01")).toBe(true);
    expect(dates.has("2026-11-02")).toBe(true);
    const nov2 = r.blocks.filter((b) => local(b.start).date === "2026-11-02").map((b) => local(b.start).hm);
    expect(nov2[0]).toBe("09:00");
  });

  it("AC-7.4 never overlaps busy time or protected times", () => {
    const busy = [
      { start: "2026-11-23T14:00:00.000Z", end: "2026-11-23T17:00:00.000Z" }, // Mon 09:00-12:00
      { start: "2026-11-24T15:30:00.000Z", end: "2026-11-24T16:10:00.000Z" }, // Tue 10:30-11:10
      { start: "2026-11-25T19:00:00.000Z", end: "2026-11-25T23:00:00.000Z" }, // Wed 14:00-18:00
    ];
    const r = planWeek(input({
      busy,
      goals: goals({ protected: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "12:00", end: "13:00", label: "Lunch" }] }),
      tasks: [task("T", "2026-11-30T04:00:00.000Z", 1500)],
    }));
    expect(r.blocks[0].start).toBe("2026-11-23T18:00:00.000Z"); // Mon 13:00, after busy and lunch
    for (const b of r.blocks) {
      for (const x of busy) expect(overlaps(b, x)).toBe(false);
      const s = local(b.start);
      const e = local(b.end);
      const weekday = new Date(`${s.date}T12:00:00Z`).getUTCDay();
      if (weekday >= 1 && weekday <= 5) expect(s.hm >= "13:00" || e.hm <= "12:00").toBe(true);
    }
  });

  it("AC-7.5 keeps each local day at or under the daily ceiling, counting kept blocks", () => {
    const kept = [{ start: "2026-11-23T14:00:00.000Z", end: "2026-11-23T15:00:00.000Z" }]; // Mon 09:00-10:00 already scheduled
    const r = planWeek(input({ goals: goals({ dailyCeilingHours: 2 }), kept, tasks: [task("T", "2026-11-30T04:00:00.000Z", 900)] }));
    const perDay = new Map<string, number>();
    for (const b of r.blocks) perDay.set(local(b.start).date, (perDay.get(local(b.start).date) ?? 0) + mins(b));
    expect(perDay.get("2026-11-23")).toBe(60);
    for (const [, m] of perDay) expect(m).toBeLessThanOrEqual(120);
    for (const b of r.blocks) for (const k of kept) expect(overlaps(b, k)).toBe(false);
  });

  it("AC-7.6 never places a chunk past the task's due time and reports the leftover as unplaced", () => {
    const due = "2026-11-23T16:00:00.000Z"; // Mon 11:00
    const r = planWeek(input({ tasks: [task("T", due, 300)] }));
    expect(r.blocks.length).toBeGreaterThan(0);
    for (const b of r.blocks) expect(Date.parse(b.end)).toBeLessThanOrEqual(Date.parse(due));
    const placed = r.blocks.reduce((t, b) => t + mins(b), 0);
    expect(r.unplaced).toEqual([{ kind: "task", ref_id: "T", title: "Task T", minutes: 300 - placed }]);
    expect(300 - placed).toBeGreaterThan(0);
  });

  it("AC-7.7 gives each active work-lane job one block of up to 90 minutes, after the task chunks", () => {
    const jobs = [
      { id: "j1", title: "Job one", lane: "work" as const, state: "ready" as const },
      { id: "j2", title: "Job two", lane: "work" as const, state: "running" as const },
      { id: "j3", title: "Done job", lane: "work" as const, state: "done" as const },
      { id: "j4", title: "Personal job", lane: "personal" as const, state: "ready" as const },
      { id: "j5", title: "Waiting job", lane: "work" as const, state: "questions" as const },
      { id: "j6", title: "Claimed job", lane: "work" as const, state: "claimed" as const },
      { id: "j7", title: "Review job", lane: "work" as const, state: "review" as const },
    ];
    const r = planWeek(input({ tasks: [task("T", "2026-11-30T04:00:00.000Z", 60)], jobs }));
    const jb = r.blocks.filter((b) => b.kind === "job");
    expect(jb.map((b) => b.ref_id)).toEqual(["j1", "j2", "j5", "j6"]);
    expect(jb.every((b) => mins(b) <= 90 && mins(b) > 0)).toBe(true);
    const taskEnd = Math.max(...r.blocks.filter((b) => b.kind === "task").map((b) => Date.parse(b.end)));
    expect(jb.every((b) => Date.parse(b.start) >= taskEnd)).toBe(true);
    expect(jb[0].title).toBe("Job one");
  });

  it("AC-7.8 gives identical output for identical input", () => {
    const i = input({
      busy: [{ start: "2026-11-24T15:30:00.000Z", end: "2026-11-24T16:10:00.000Z" }],
      tasks: [task("A", "2026-11-27T22:00:00.000Z", 250), task("B", "2026-11-25T22:00:00.000Z", 95)],
      jobs: [{ id: "j1", title: "Job", lane: "work", state: "ready" }],
    });
    expect(planWeek(i)).toEqual(planWeek(structuredClone(i)));
  });
});
