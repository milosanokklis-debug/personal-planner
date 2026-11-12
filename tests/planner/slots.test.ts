import { describe, expect, it } from "vitest";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { freeSlots, type Slot } from "@/lib/planner/slots";
import { planDeterministic, type PlanGoal } from "@/lib/planner/deterministic";

const TZ = "America/New_York";
const ms = (s: string) => Date.parse(s);
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
const hourET = (iso: string) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
const etDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const noOverlapAmong = (xs: { start: string; end: string }[]) =>
  xs.every((a, i) => xs.every((b, j) => i === j || !overlaps(a, b)));

describe("boundaries", () => {
  it("AC-2.1 defaults for bad input", () => {
    expect(parseBoundaries(null)).toEqual({
      tz: TZ, sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: 10,
    });
    expect(parseBoundaries({ planner: { boundaries: { bufferMin: "x" } } }).bufferMin).toBe(10);
  });
});

describe("AC-2.1 free slots", () => {
  // week containing fall back 2026-11-01 (ET): Sat 10-31 to Sat 11-07
  const from = "2026-10-31T04:00:00.000Z";
  const to = "2026-11-07T05:00:00.000Z";
  const boundaries = parseBoundaries(null);
  const events = [
    { start: "2026-11-01T14:00:00.000Z", end: "2026-11-01T15:00:00.000Z" },
    { start: "2026-11-02T15:00:00.000Z", end: "2026-11-02T16:30:00.000Z" },
  ];
  const fixedSessions = [{ start: "2026-11-03T18:00:00.000Z", end: "2026-11-03T19:00:00.000Z" }];
  const allDay = { start: "2026-11-04T05:00:00.000Z", end: "2026-11-05T05:00:00.000Z", all_day: 1 };

  it("AC-2.1 avoids events, locked sessions, buffers and sleep across DST", () => {
    const slots = freeSlots({ from, to, tz: TZ, events, fixedSessions, boundaries, periods: [] });
    expect(slots.length).toBeGreaterThan(10);
    const buf = 10 * 60000;
    for (const b of [...events, ...fixedSessions]) {
      const padded = { start: new Date(ms(b.start) - buf).toISOString(), end: new Date(ms(b.end) + buf).toISOString() };
      for (const s of slots) expect(overlaps(s, padded)).toBe(false);
    }
    for (const s of slots) {
      expect(ms(s.start)).toBeGreaterThanOrEqual(ms(from));
      expect(ms(s.end)).toBeLessThanOrEqual(ms(to));
      expect(ms(s.end)).toBeGreaterThan(ms(s.start));
      for (let t = ms(s.start); t < ms(s.end); t += 30 * 60000) {
        const h = hourET(new Date(t).toISOString());
        expect(h >= 7 && h < 23).toBe(true);
      }
      const he = hourET(new Date(ms(s.end) - 1).toISOString());
      expect(he >= 7 && he < 23).toBe(true);
    }
    // exact bounds around the Nov 1 event (09:00-10:00 EST) with 10 min buffer
    const before = slots.find((s) => s.end === "2026-11-01T13:50:00.000Z");
    expect(before).toBeDefined();
    expect(slots.some((s) => s.start === "2026-11-01T15:10:00.000Z")).toBe(true);
    // DST: sleep begins at 23:00 local on both sides of fall back
    expect(slots.some((s) => s.end === "2026-11-01T03:00:00.000Z")).toBe(true); // 23:00 EDT Oct 31
    expect(slots.some((s) => s.end === "2026-11-02T04:00:00.000Z")).toBe(true); // 23:00 EST Nov 1
    expect(noOverlapAmong(slots)).toBe(true);
    const sorted = [...slots].sort((a: Slot, b: Slot) => ms(a.start) - ms(b.start));
    expect(slots).toEqual(sorted);
  });

  it("AC-2.1 all-day events do not block", () => {
    const a = freeSlots({ from, to, tz: TZ, events: [], fixedSessions: [], boundaries, periods: [] });
    const b = freeSlots({ from, to, tz: TZ, events: [allDay], fixedSessions: [], boundaries, periods: [] });
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it("AC-2.1 DST day uses wall-clock sleep (07:00 EST = 12:00Z on Nov 1)", () => {
    const slots = freeSlots({ from, to, tz: TZ, events: [], fixedSessions: [], boundaries, periods: [] });
    const nov1 = slots.filter((s) => s.start.startsWith("2026-11-01"));
    expect(nov1.length).toBeGreaterThan(0);
    expect(nov1[0].start).toBe("2026-11-01T12:00:00.000Z");
  });
});

describe("AC-2.2 deterministic plan", () => {
  const boundaries = parseBoundaries(null);
  const from = "2026-11-09T05:00:00.000Z"; // Mon
  const to = "2026-11-16T05:00:00.000Z";
  const slots = freeSlots({ from, to, tz: TZ, events: [], fixedSessions: [], boundaries, periods: [] });
  const goals: PlanGoal[] = [
    { id: "gym", kind: "gym", title: "Gym", duration_min: 60, frequency: "3x/week", preferred_times: "morning", priority: 2 },
    { id: "essay", kind: "homework", title: "Essay", duration_min: 120, deadline: "2026-11-13T23:59:00-05:00", priority: 3 },
  ];
  it("AC-2.2 planned sessions avoid existing sessions inside free slots", () => {
    const existing = { goal_id: "gym", start: "2026-11-10T14:00:00.000Z", end: "2026-11-10T15:00:00.000Z" }; // Tue 09-10 EST
    expect(slots.some((f) => ms(f.start) <= ms(existing.start) && ms(existing.end) <= ms(f.end))).toBe(true);
    const plan = planDeterministic({ goals, slots, existingSessions: [existing], periods: [], now: from, tz: TZ });
    expect(plan.sessions.length).toBeGreaterThan(0);
    for (const s of plan.sessions) expect(overlaps(s, existing)).toBe(false);
  });
  it("AC-2.2 gym gets 3 morning sessions, essay before Friday, no overlap", () => {
    const plan = planDeterministic({ goals, slots, existingSessions: [], periods: [], now: from, tz: TZ });
    const gym = plan.sessions.filter((s) => s.goal_id === "gym");
    const essay = plan.sessions.filter((s) => s.goal_id === "essay");
    expect(plan.unplaced).toEqual([]);
    expect(gym).toHaveLength(3);
    expect(new Set(gym.map((s) => etDate(s.start))).size).toBe(3);
    for (const s of gym) {
      expect(hourET(s.start)).toBeLessThan(12);
      expect(ms(s.end) - ms(s.start)).toBe(60 * 60000);
    }
    expect(essay).toHaveLength(1);
    expect(ms(essay[0].end)).toBeLessThanOrEqual(ms("2026-11-13T23:59:00-05:00"));
    expect(ms(essay[0].end) - ms(essay[0].start)).toBe(120 * 60000);
    expect(noOverlapAmong(plan.sessions)).toBe(true);
    for (const s of plan.sessions) expect(slots.some((f) => ms(f.start) <= ms(s.start) && ms(s.end) <= ms(f.end))).toBe(true);
  });
});

describe("AC-2.3 periods", () => {
  const boundaries = parseBoundaries(null);
  const from = "2026-11-09T05:00:00.000Z";
  const to = "2026-11-23T05:00:00.000Z";
  const slots = freeSlots({ from, to, tz: TZ, events: [], fixedSessions: [], boundaries, periods: [] });
  const now = from;
  it("AC-2.3 no homework/work sessions inside a break, gym continues", () => {
    const brk = { kind: "break" as const, start: "2026-11-14T05:00:00.000Z", end: "2026-11-21T05:00:00.000Z" };
    const goals: PlanGoal[] = [
      { id: "hw", kind: "homework", title: "HW", duration_min: 60, frequency: "daily" },
      { id: "wk", kind: "work", title: "Work", duration_min: 60, frequency: "daily" },
      { id: "gy", kind: "gym", title: "Gym", duration_min: 60, frequency: "daily" },
    ];
    const plan = planDeterministic({ goals, slots, existingSessions: [], periods: [brk], now, tz: TZ });
    expect(plan.sessions.length).toBeGreaterThan(0);
    const restricted = plan.sessions.filter((s) => s.goal_id !== "gy");
    for (const s of restricted) expect(overlaps(s, brk)).toBe(false);
    const hw = plan.sessions.filter((s) => s.goal_id === "hw");
    expect(hw.some((s) => ms(s.end) <= ms(brk.start))).toBe(true);
    expect(hw.some((s) => ms(s.start) >= ms(brk.end))).toBe(true);
    expect(plan.sessions.some((s) => s.goal_id === "gy" && overlaps(s, brk))).toBe(true);
  });
  it("AC-2.3 finals in 10 days give study goals more sessions", () => {
    const study: PlanGoal[] = [{ id: "st", kind: "homework", title: "Study", duration_min: 60, frequency: "weekly" }];
    const finals = { kind: "finals" as const, start: "2026-11-19T05:00:00.000Z", end: "2026-11-23T05:00:00.000Z" };
    const base = planDeterministic({ goals: study, slots, existingSessions: [], periods: [], now, tz: TZ });
    const withF = planDeterministic({ goals: study, slots, existingSessions: [], periods: [finals], now, tz: TZ });
    expect(base.sessions.length).toBeGreaterThan(0);
    expect(withF.sessions.length).toBeGreaterThan(base.sessions.length);
    for (const s of withF.sessions) expect(ms(s.end)).toBeLessThanOrEqual(ms(finals.end));
    expect(withF.sessions.filter((s) => ms(s.start) < ms(finals.start)).length).toBeGreaterThan(
      base.sessions.filter((s) => ms(s.start) < ms(finals.start)).length,
    );
  });
});

describe("AC-2.4 no free time", () => {
  const goals: PlanGoal[] = [
    { id: "a", kind: "gym", title: "A", duration_min: 60, frequency: "3x/week" },
    { id: "b", kind: "homework", title: "B", duration_min: 120 },
  ];
  it("AC-2.4 empty slots: nothing placed, all goals unplaced", () => {
    const plan = planDeterministic({ goals, slots: [], existingSessions: [], periods: [], now: "2026-11-09T05:00:00.000Z", tz: TZ });
    expect(plan.sessions).toEqual([]);
    expect(plan.unplaced.map((u) => u.goal_id).sort()).toEqual(["a", "b"]);
  });
  it("AC-2.4 scarce slots: fewer sessions, unplaced listed, no overlap", () => {
    const slots = [{ start: "2026-11-09T14:00:00.000Z", end: "2026-11-09T15:00:00.000Z" }];
    const plan = planDeterministic({ goals, slots, existingSessions: [], periods: [], now: "2026-11-09T05:00:00.000Z", tz: TZ });
    expect(plan.sessions.length).toBe(1);
    expect(plan.sessions[0].goal_id).toBe("a");
    expect(ms(plan.sessions[0].start)).toBeGreaterThanOrEqual(ms(slots[0].start));
    expect(ms(plan.sessions[0].end)).toBeLessThanOrEqual(ms(slots[0].end));
    const b = plan.unplaced.find((u) => u.goal_id === "b");
    expect(b).toBeDefined();
    expect(b!.reason.length).toBeGreaterThan(0);
    expect(plan.unplaced.length).toBeGreaterThan(0);
    expect(noOverlapAmong(plan.sessions)).toBe(true);
  });
});
