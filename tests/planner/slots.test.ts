import { describe, expect, it } from "vitest";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { freeSlots, type Slot } from "@/lib/planner/slots";

const TZ = "America/New_York";
const ms = (s: string) => Date.parse(s);
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
const hourET = (iso: string) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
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
    expect(slots.length).toBe(10);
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
