import { describe, expect, it } from "vitest";
import { etaLabel } from "@/lib/ops/estimate";

const est = (over: object = {}) => ({ bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, ...over });
const started = { at: "2026-12-04T19:40:00.000Z", text: "builder started on agent@zeepo (session x)" };
const NOW = new Date("2026-12-04T20:00:00.000Z");

describe("etaLabel", () => {
  it("building: build start plus the range, in EST", () => {
    expect(etaLabel({ state: "building", estimate: est({ min_minutes: 0, max_minutes: 15 }), progress: [started] }, NOW)).toBe("ETA ~2:40-2:55 PM ET");
  });

  it("building in July renders EDT", () => {
    const p = [{ at: "2026-07-10T19:40:00.000Z", text: "builder started on x" }];
    expect(etaLabel({ state: "building", estimate: est({ min_minutes: 10, max_minutes: 20 }), progress: p }, NOW)).toBe("ETA ~3:50-4:00 PM ET");
  });

  it("building across noon writes both periods", () => {
    const p = [{ at: "2026-12-04T16:30:00.000Z", text: "builder started on x" }];
    expect(etaLabel({ state: "building", estimate: est({ min_minutes: 20, max_minutes: 40 }), progress: p }, NOW)).toBe("ETA ~11:50 AM-12:10 PM ET");
  });

  it("building without a builder start entry counts from now and says so", () => {
    const l = etaLabel({ state: "building", estimate: est({ min_minutes: 10, max_minutes: 20 }), progress: [{ at: "2026-12-04T19:00:00.000Z", text: "approved by x" }] }, NOW);
    expect(l).toBe("ETA ~3:10-3:20 PM ET (from now)");
  });

  it("a re-claimed job counts from the latest builder start", () => {
    const p = [{ at: "2026-12-04T15:00:00.000Z", text: "builder started on x" }, started];
    expect(etaLabel({ state: "building", estimate: est({ min_minutes: 15, max_minutes: 30 }), progress: p }, NOW)).toBe("ETA ~2:55-3:10 PM ET");
  });

  it("done, dead and cancelled show nothing", () => {
    for (const state of ["done", "dead", "cancelled"]) expect(etaLabel({ state, estimate: est({ min_minutes: 1, max_minutes: 2 }), progress: [] }, NOW)).toBeNull();
  });

  it("no estimate says so", () => {
    expect(etaLabel({ state: "building", estimate: null, progress: [] }, NOW)).toBe("no estimate");
  });

  it("an estimate without minutes shows the bucket and no clock time", () => {
    const l = etaLabel({ state: "building", estimate: est(), progress: [started] }, NOW)!;
    expect(l).toBe("M · no time range");
  });

  it("approved waits for a Builder: minutes, no clock time", () => {
    const l = etaLabel({ state: "approved", estimate: est({ min_minutes: 15, max_minutes: 30 }), progress: [] }, NOW)!;
    expect(l).toBe("Estimate from when a Builder picks it up: ~15-30 min");
    expect(l).not.toMatch(/ET/);
  });
});
