import { describe, expect, it } from "vitest";
import type { Job } from "@ops-hub/client";
import { formatIn, isZone, zoneList } from "@/lib/ops/zone";
import { doneGate } from "@/lib/ops/projects-shape";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";
import { DEFAULT_FILTER, filterJobs } from "@/lib/ops/work-mode-filters";
import { closedGroups, type Card, type Overview } from "@/lib/ops/work-mode-overview";
import { byDay } from "@/lib/ops/work-mode-timeline";

const [NY, LA, TOKYO] = ["America/New_York", "America/Los_Angeles", "Asia/Tokyo"];
/** Sunday 2026-11-29, 11:30 PM in New York and 1:30 PM on Monday in Tokyo. */
const LATE = "2026-11-30T04:30:00Z";

describe("formatIn", () => {
  it("AC-2.1 gives the same instant in New York, Los Angeles and UTC, with the zone's short name", () => {
    expect([NY, LA, "UTC"].map((z) => formatIn(z, "2026-12-04T19:55:00Z", "short", true))).toEqual(["Dec 4, 2:55 PM EST", "Dec 4, 11:55 AM PST", "Dec 4, 7:55 PM UTC"]);
  });

  it("AC-2.1 names EDT and EST either side of the clock change", () => {
    expect(formatIn(NY, "2026-11-01T05:30:00Z", "time", true)).toBe("1:30 AM EDT");
    expect(formatIn(NY, "2026-11-01T06:30:00Z", "time", true)).toBe("1:30 AM EST");
    expect(formatIn(NY, "2026-07-04T16:05:00Z", "short", true)).toBe("Jul 4, 12:05 PM EDT");
  });

  it("AC-2.1 leaves the name out for a compact time, and takes milliseconds too", () => {
    expect(formatIn(TOKYO, LATE, "short")).toBe("Nov 30, 1:30 PM");
    expect(formatIn(NY, Date.parse(LATE), "week")).toBe("Sun 11:30 PM");
    expect(formatIn(LA, LATE, "full")).toBe("Nov 29, 2026, 8:30:00 PM PST");
  });

  it("AC-2.1 lists UTC and each IANA zone once", () => {
    expect(zoneList().filter((z) => z === "UTC")).toHaveLength(1);
    expect(zoneList()).toContain(TOKYO);
    expect(isZone("UTC")).toBe(true);
  });
});

describe("day grouping follows the zone", () => {
  const card = { id: "a", title: "A", column: "done", state: "done", closedAt: LATE, group: "o/r" } as unknown as Card;
  const ov = { projects: [], cards: [card] } as unknown as Overview;

  it("AC-2.2 the timeline's days", () => {
    expect(byDay([card], NY)[0].title).toBe("Sun, Nov 29, 2026");
    expect(byDay([card], TOKYO)[0].title).toBe("Mon, Nov 30, 2026");
  });

  it("AC-2.2 the Done view's weeks", () => {
    const week = (z: string) => closedGroups(ov, ov.cards, "week", z)[0].periods[0].title;
    expect([week(NY), week(TOKYO)]).toEqual(["Week of Nov 23, 2026", "Week of Nov 30, 2026"]);
  });

  it("AC-2.2 the repo page's day filter", () => {
    const job = { id: "a", state: "building", lastActivity: LATE, agent: null } as unknown as Parameters<typeof filterJobs>[0][number];
    const on = (day: string, z: string) => filterJobs([job], { ...DEFAULT_FILTER, range: "custom", from: day, to: day }, Date.parse(LATE), z).length;
    expect([on("2026-11-29", NY), on("2026-11-29", TOKYO), on("2026-11-30", TOKYO)]).toEqual([1, 0, 1]);
  });

  it("AC-2.2 the dashboard's days", () => {
    const job = { id: "j", lane: "work", repo: "o/r", title: "T", state: "done", questions: [], progress: [], flags: [], last_activity_at: LATE } as unknown as Job;
    const doneOn = (z: string) => buildDashboard([job], "work", Date.parse("2026-11-30T20:00:00Z"), z).series.find((d) => d.done)?.day;
    expect([doneOn(NY), doneOn(TOKYO)]).toEqual(["2026-11-29", "2026-11-30"]);
  });

  it("AC-2.2 when a project was verified", () => {
    const p = { state: "done" as const, drive: "auto" as const, verify_requested_at: LATE, verified_at: LATE };
    expect([doneGate(p, NY), doneGate(p, TOKYO)]).toEqual(["Verified Nov 29, 11:30 PM", "Verified Nov 30, 1:30 PM"]);
  });
});
