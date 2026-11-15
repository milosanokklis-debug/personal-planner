import { describe, expect, it } from "vitest";
import { isoToLocal, localToIso, moveRange, rangeFromMinutes, resizeRange } from "@/components/calendar/edit-time";

// Calendar merge edit-time: America/New_York wall-clock arithmetic across DST. Pure functions, no fakes.
// Spring forward: 2027-03-14 02:00 EST -> 03:00 EDT (02:xx does not exist). Fall back: 2027-11-07 02:00 EDT -> 01:00 EST (01:xx is ambiguous, not asserted).

describe("moveRange across DST (America/New_York)", () => {
  it("snaps the new start to the 15-minute grid, rounding down under half a step", () => {
    const r = { start: "2027-03-13T14:00:00.000Z", end: "2027-03-13T15:00:00.000Z" }; // 09:00 EST to 10:00 EST
    expect(moveRange(r, 7)).toEqual({ start: "2027-03-13T14:00:00.000Z", end: "2027-03-13T15:00:00.000Z" });
  });

  it("snaps the new start up at half a step or more", () => {
    const r = { start: "2027-03-13T14:00:00.000Z", end: "2027-03-13T15:00:00.000Z" };
    expect(moveRange(r, 8)).toEqual({ start: "2027-03-13T14:15:00.000Z", end: "2027-03-13T15:15:00.000Z" });
  });

  it("keeps wall-clock duration when the block moves across the spring-forward gap", () => {
    // 22:00 EST to 23:00 EST on 2027-03-13 (1h). Move 10h: 08:00 to 09:00 EDT on 2027-03-14.
    const r = { start: "2027-03-14T03:00:00.000Z", end: "2027-03-14T04:00:00.000Z" };
    expect(moveRange(r, 600)).toEqual({ start: "2027-03-14T12:00:00.000Z", end: "2027-03-14T13:00:00.000Z" });
  });

  it("keeps wall-clock duration when the block itself spans spring forward", () => {
    // 23:00 EST on 03-13 to 06:00 EDT on 03-14: 7h wall, 6h real. Move one day: 23:00 EDT to 06:00 EDT on 03-15.
    const r = { start: "2027-03-14T04:00:00.000Z", end: "2027-03-14T10:00:00.000Z" };
    expect(moveRange(r, 0, 1)).toEqual({ start: "2027-03-15T03:00:00.000Z", end: "2027-03-15T10:00:00.000Z" });
  });

  it("moves a block by whole days without shifting its wall-clock time across fall back", () => {
    // 00:00 EDT to 03:00 EST on 2027-11-07 (3h wall, 4h real). Move one day: 00:00 EST to 03:00 EST on 11-08.
    const r = { start: "2027-11-07T04:00:00.000Z", end: "2027-11-07T08:00:00.000Z" };
    expect(moveRange(r, 0, 1)).toEqual({ start: "2027-11-08T05:00:00.000Z", end: "2027-11-08T08:00:00.000Z" });
  });

  it("keeps wall-clock duration when a block moves across fall back", () => {
    // 22:00 EDT to 23:00 EDT on 2027-11-06 (1h). Move 10h: 08:00 to 09:00 EST on 11-07.
    const r = { start: "2027-11-07T02:00:00.000Z", end: "2027-11-07T03:00:00.000Z" };
    expect(moveRange(r, 600)).toEqual({ start: "2027-11-07T13:00:00.000Z", end: "2027-11-07T14:00:00.000Z" });
  });
});

describe("resizeRange across DST (America/New_York)", () => {
  it("snaps the new end to 15 minutes on the spring-forward day", () => {
    // 00:00 EST to 01:00 EST on 2027-03-14. Add 120 min: end lands on 03:00 EDT (after the gap).
    const r = { start: "2027-03-14T05:00:00.000Z", end: "2027-03-14T06:00:00.000Z" };
    expect(resizeRange(r, 120)).toEqual({ start: "2027-03-14T05:00:00.000Z", end: "2027-03-14T07:00:00.000Z" });
  });

  it("never shrinks below start plus 15 minutes across fall back", () => {
    // 00:00 EDT to 03:00 EST on 2027-11-07. Subtract 600 min: clamps to 00:15 EDT.
    const r = { start: "2027-11-07T04:00:00.000Z", end: "2027-11-07T08:00:00.000Z" };
    expect(resizeRange(r, -600)).toEqual({ start: "2027-11-07T04:00:00.000Z", end: "2027-11-07T04:15:00.000Z" });
  });
});

describe("rangeFromMinutes across DST (America/New_York)", () => {
  it("builds a range on the spring-forward day from 01:00 EST to 04:00 EDT", () => {
    expect(rangeFromMinutes("2027-03-14", 60, 240)).toEqual({
      start: "2027-03-14T06:00:00.000Z",
      end: "2027-03-14T08:00:00.000Z",
    });
  });

  it("builds a range on the fall-back day from 00:00 EDT to 03:00 EST", () => {
    expect(rangeFromMinutes("2027-11-07", 0, 180)).toEqual({
      start: "2027-11-07T04:00:00.000Z",
      end: "2027-11-07T08:00:00.000Z",
    });
  });

  it("snaps the drag to the 15-minute grid and returns null for a span under 15 minutes", () => {
    expect(rangeFromMinutes("2027-03-14", 100, 105)).toBeNull();
    // Minutes 5 and 62 snap to 0 and 60: 00:00 EST to 01:00 EST on the spring-forward day.
    expect(rangeFromMinutes("2027-03-14", 62, 5)).toEqual({
      start: "2027-03-14T05:00:00.000Z",
      end: "2027-03-14T06:00:00.000Z",
    });
  });
});

describe("localToIso and isoToLocal across DST (America/New_York)", () => {
  it("reads a datetime-local value as ET on the spring-forward day", () => {
    expect(localToIso("2027-03-14T01:30")).toBe("2027-03-14T06:30:00.000Z");
    expect(localToIso("2027-03-14T03:00")).toBe("2027-03-14T07:00:00.000Z");
  });

  it("reads a datetime-local value as ET on the fall-back day, before the ambiguous hour", () => {
    expect(localToIso("2027-11-07T00:30")).toBe("2027-11-07T04:30:00.000Z");
  });

  it("returns null for an invalid datetime-local value", () => {
    expect(localToIso("not-a-date")).toBeNull();
  });

  it("formats instants as ET wall-clock values on both sides of the changes", () => {
    expect(isoToLocal(Date.parse("2027-03-14T07:00:00.000Z"))).toBe("2027-03-14T03:00");
    expect(isoToLocal(Date.parse("2027-11-07T13:00:00.000Z"))).toBe("2027-11-07T08:00");
  });

  it("round-trips a wall-clock value through an instant on each side of the changes", () => {
    for (const v of ["2027-03-13T23:45", "2027-03-14T03:15", "2027-11-06T22:00", "2027-11-07T08:30"]) {
      const iso = localToIso(v);
      expect(iso).not.toBeNull();
      expect(isoToLocal(Date.parse(iso as string))).toBe(v);
    }
  });
});
