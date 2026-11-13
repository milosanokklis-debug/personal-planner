import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { applyOnboarding } from "@/lib/onboarding/apply";
import { saveAnswer } from "@/lib/profile";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { setProfile } from "@/lib/memory/profile";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { place } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, Routine } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));

beforeEach(() => {
  h.ext.mockReset().mockResolvedValue({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
});

const TZ = "America/New_York";
const A = "u-meals";
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 New York
const DAY1 = "2026-02-02";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const ms = (iso: string) => Date.parse(iso);
const mins = (b: { start: string; end: string }) => (ms(b.end) - ms(b.start)) / 60000;
/** Minutes after local midnight of DAY1 (all test days are DST-free in February). */
const clock = (iso: string) => (ms(iso) - ms(L(DAY1, "00:00"))) / 60000;
const hm = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, TZ, "{}");
  storeDefaultRoutines(db, A);
  return db;
}
const frame = (db: ReturnType<typeof setup>) =>
  buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 2 * 86400000 }).input;
const day1 = (r: PlaceResult, ref: string) => r.blocks.filter((b) => b.ref === ref && clock(b.start) >= 0 && clock(b.start) < 1440);

describe("AC-3.1 dont_care meals get realistic default times", () => {
  const placed = () => {
    const db = setup();
    setProfile(db, A, { sleep: { start: "23:00", end: "07:00" } }); // wake 07:00; meals stay at the dont_care defaults
    return place(frame(db));
  };
  it("AC-3.1 breakfast starts 07:00-08:00, lunch 11:30-13:30, dinner 17:30-19:30 on an empty day", () => {
    const r = placed();
    const [b] = day1(r, "routine:breakfast");
    const [l] = day1(r, "routine:lunch");
    const [d] = day1(r, "routine:dinner");
    expect(clock(b.start)).toBeGreaterThanOrEqual(hm("07:00"));
    expect(clock(b.start)).toBeLessThanOrEqual(hm("08:00"));
    expect(clock(l.start)).toBeGreaterThanOrEqual(hm("11:30"));
    expect(clock(l.start)).toBeLessThanOrEqual(hm("13:30"));
    expect(clock(d.start)).toBeGreaterThanOrEqual(hm("17:30"));
    expect(clock(d.start)).toBeLessThanOrEqual(hm("19:30"));
  });
  it("AC-3.1 each meal lasts 20-45 min (breakfast 20-30)", () => {
    const r = placed();
    for (const ref of ["routine:breakfast", "routine:lunch", "routine:dinner"]) {
      const [b] = day1(r, ref);
      expect(mins(b)).toBeGreaterThanOrEqual(20);
      expect(mins(b)).toBeLessThanOrEqual(45);
    }
    expect(mins(day1(r, "routine:breakfast")[0])).toBeLessThanOrEqual(30);
  });
  it("AC-3.1 lunch and dinner sit at their preferred 12:30 and 18:30, not at the window edge", () => {
    const r = placed();
    expect(Math.abs(clock(day1(r, "routine:lunch")[0].start) - hm("12:30"))).toBeLessThanOrEqual(15);
    expect(Math.abs(clock(day1(r, "routine:dinner")[0].start) - hm("18:30"))).toBeLessThanOrEqual(15);
  });
});

describe("AC-3.2 a stated meal time is the preferred start", () => {
  it("AC-3.2 stated lunch 13:00 for 40 min starts at 13:00 (+-5 min) and lasts 40 min", async () => {
    const db = setup();
    saveAnswer(db, A, "meals.lunch", { time: "13:00", minutes: 40 }, "next");
    await applyOnboarding(db, A); // the real route: onboarding writes the profile window, the planner must still prefer the stated time
    const [l] = day1(place(frame(db)), "routine:lunch");
    expect(Math.abs(clock(l.start) - hm("13:00"))).toBeLessThanOrEqual(5);
    expect(mins(l)).toBe(40);
  });
  it("AC-3.2 pickPieces takes the free start nearest Routine.prefer, not the earliest", () => {
    const lunch: Routine = { ref: "routine:lunch", kind: "meal", title: "Lunch", windowStart: "11:00", windowEnd: "15:00", minMin: 30, prefer: "13:00" };
    const r = place(mk({ routines: [lunch] }));
    const [l] = day1(r, "routine:lunch");
    expect(Math.abs(clock(l.start) - hm("13:00"))).toBeLessThanOrEqual(5);
  });
});

function mk(over: Partial<PlaceInput> = {}, days = 1): PlaceInput {
  return {
    window: { start: L(DAY1, "00:00"), end: L(addDays(DAY1, days), "00:00") },
    tz: TZ, now: L(DAY1, "00:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 0 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 0,
    ...over,
  };
}

describe("AC-3.3 a fixed commitment over the preferred lunch moves lunch", () => {
  it("AC-3.3 lunch still happens, outside the fixed block, with no routine-short in the result", async () => {
    const db = setup();
    const ev = addEvent(db, A, { key: "meeting", title: "All-day workshop", start: L(DAY1, "11:30"), end: L(DAY1, "14:30") });
    upsertTriage(db, A, { eventId: ev, class: "essential", contentHash: "h" });
    const { runPlanner } = await import("@/lib/planner");
    const res = await runPlanner({ id: A, email: "a@x.test" }, { runId: "r", trigger: "manual", now: NOW, db });
    expect(JSON.stringify(res)).not.toMatch(/Lunch.*(got \d+ of|missing or too short)/);
    const rows = db.prepare("SELECT start, end FROM planned_sessions WHERE user_id=? AND title='Lunch' AND category='routine' ORDER BY start").all(A) as { start: string; end: string }[];
    const first = rows.find((x) => clock(x.start) >= 0 && clock(x.start) < 1440);
    expect(first).toBeTruthy();
    const f = { s: ms(L(DAY1, "11:30")), e: ms(L(DAY1, "14:30")) };
    expect(ms(first!.end) <= f.s || ms(first!.start) >= f.e).toBe(true);
  });
});

describe("AC-3.4 overfull day shrinks routines before dropping any", () => {
  it("AC-3.4 routines with a target longer than minMin shrink toward minMin; none is dropped", () => {
    const rt = (ref: string, minMin: number, targetMin: number): Routine => ({ ref, kind: "meal", title: ref, windowStart: "09:00", windowEnd: "13:00", minMin, targetMin });
    const input = mk({
      fixed: [{ ref: "fx", title: "Class", start: L(DAY1, "09:00"), end: L(DAY1, "12:00") }], // leaves 60 min of the window
      routines: [rt("r1", 25, 60), rt("r2", 25, 60)],
    });
    const r = place(input);
    for (const ref of ["r1", "r2"]) {
      const got = day1(r, ref).reduce((s, b) => s + mins(b), 0);
      expect(got).toBeGreaterThanOrEqual(25);
    }
    expect(r.warnings.filter((w) => w.code === "routine-short")).toEqual([]);
  });
  it("AC-3.4 when even minMin cannot fit, the routine is reported (warning), never silently dropped", () => {
    const input = mk({
      fixed: [{ ref: "fx", title: "Class", start: L(DAY1, "09:00"), end: L(DAY1, "12:50") }],
      routines: [{ ref: "r1", kind: "meal", title: "r1", windowStart: "09:00", windowEnd: "13:00", minMin: 30 }],
    });
    const r = place(input);
    expect(r.warnings.some((w) => w.code === "routine-short" && w.ref === "r1")).toBe(true); // only 10 of 30 min fit
  });
});

describe("AC-3.5 sleep is never widened", () => {
  it("AC-3.5 with a fixed commitment over the end of the sleep window, sleep stays inside 23:00-07:00", async () => {
    const db = setup();
    const ev = addEvent(db, A, { key: "early", title: "Early flight", start: L(addDays(DAY1, 1), "05:30"), end: L(addDays(DAY1, 1), "09:00") });
    upsertTriage(db, A, { eventId: ev, class: "essential", contentHash: "h" });
    const { runPlanner } = await import("@/lib/planner");
    await runPlanner({ id: A, email: "a@x.test" }, { runId: "r", trigger: "manual", now: NOW, db });
    const rows = db.prepare("SELECT start, end FROM planned_sessions WHERE user_id=? AND title='Sleep' AND category='routine'").all(A) as { start: string; end: string }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const s of rows) {
      const c0 = clock(s.start);
      const c1 = clock(s.end);
      const startMod = ((c0 % 1440) + 1440) % 1440;
      const endMod = ((c1 % 1440) + 1440) % 1440;
      expect(startMod >= hm("23:00") || startMod <= hm("07:00")).toBe(true);
      expect(endMod <= hm("07:00") || endMod === 0).toBe(true);
    }
  });
  it("AC-3.5 a sleep routine the planner receives keeps its window (windowStart/windowEnd unchanged in the frame)", () => {
    const db = setup();
    const sleep = frame(db).routines.find((r) => r.kind === "sleep")!;
    expect([sleep.windowStart, sleep.windowEnd]).toEqual(["23:00", "07:00"]);
    expect(sleep.prefer).toBeUndefined();
  });
});
