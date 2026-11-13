import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { createGoal } from "@/lib/goals";
import { applyOnboarding } from "@/lib/onboarding/apply";
import { saveAnswer } from "@/lib/profile";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { place } from "@/lib/planner/place";
import type { PlaceResult } from "@/lib/planner/place";
import { zonedToUtc } from "@/lib/planner/slots";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { addAccount, addUser } from "../fixtures/judgment/week";

// Red tests (step 4): profile feed, long-term goals as Projects, blockKey on every block.
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude"; // no real model calls: estimator falls back
});

const TZ = "America/New_York";
const A = "u-profile";
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 New York
const L = (date: string, time: string) => zonedToUtc(date, time, TZ);
const ms = (iso: string) => Date.parse(iso);
const mins = (b: { start: string; end: string }) => (ms(b.end) - ms(b.start)) / 60000;
const KEYS = /^(homework|task|meal|sleep|shower|exercise|routine|project|free|soft|job:.+)$/;

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, TZ, "{}");
  return db;
}
const frame = (db: ReturnType<typeof setup>, days = 7) =>
  buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + days * 86400000 }).input;
const goalRows = (db: ReturnType<typeof setup>) => db.prepare("SELECT id, kind FROM goals WHERE user_id=?").all(A) as { id: string; kind: string }[];
const answer = (path: string, value: unknown, db: ReturnType<typeof setup>) => saveAnswer(db, A, path, value, "next");

describe("AC-4.1 wizard long-term goal", () => {
  it("AC-4.1 a personal weekly 90 min wizard goal is a Project with weeklyMinMin 90, not a routine", async () => {
    const db = setup();
    answer("goals", [{ title: "Learn piano", kind: "long_term", estimateHours: 1.5, estimatedBy: "user" }], db);
    await applyOnboarding(db, A);
    const g = db.prepare("SELECT id, kind, frequency, duration_min FROM goals WHERE user_id=? AND title=?").get(A, "Learn piano") as { id: string; kind: string; frequency: string; duration_min: number };
    expect(g).toMatchObject({ kind: "personal", frequency: "weekly", duration_min: 90 });
    const input = frame(db);
    const ref = `goal:${g.id}`;
    expect(input.projects.find((p) => p.ref === ref)).toMatchObject({ weeklyMinMin: 90 });
    expect(input.routines.some((r) => r.ref === ref)).toBe(false);
  });
});

describe("AC-4.2 far-off homework goal", () => {
  it("AC-4.2 a homework goal due in 30 days is a Project and gets at least its weekly minimum in a normal week", () => {
    const db = setup();
    const deadline = new Date(NOW.getTime() + 30 * 86400000).toISOString();
    const g = createGoal(db, A, { kind: "homework", title: "Thesis", deadline, duration_min: 90, frequency: "weekly" } as never);
    const input = frame(db);
    const ref = `goal:${g.id}`;
    expect(input.tasks.some((t) => t.ref === ref)).toBe(false);
    const proj = input.projects.find((p) => p.ref === ref);
    expect(proj).toBeDefined();
    expect(proj!.weeklyMinMin).toBeGreaterThanOrEqual(90);
    const r = place(input);
    const total = r.blocks.filter((b) => b.ref === ref).reduce((s, b) => s + mins(b), 0);
    expect(total).toBeGreaterThanOrEqual(proj!.weeklyMinMin!);
  });
});

describe("goal weekly minutes", () => {
  it("a 45 min x3/week goal keeps 135 weekly minutes (duration is per session)", () => {
    const db = setup();
    const deadline = new Date(NOW.getTime() + 30 * 86400000).toISOString();
    const g = createGoal(db, A, { kind: "homework", title: "Reading", deadline, duration_min: 45, frequency: "3x/week" } as never);
    const proj = frame(db).projects.find((p) => p.ref === `goal:${g.id}`);
    expect(proj).toBeDefined();
    expect(proj!.weeklyMinMin).toBeGreaterThanOrEqual(135);
  });
});

describe("AC-4.3 exercise and shower from the profile", () => {
  it("AC-4.3 exercise 3x/week 45 min and a 12 min shower are placed with that length and frequency", async () => {
    const db = setup();
    answer("exercise", { perWeek: 3, unit: "week", minutes: 45, kind: "running" }, db);
    answer("shower", { minutes: 12 }, db);
    await applyOnboarding(db, A);
    const r = place(frame(db));
    const ex = r.blocks.filter((b) => b.ref === "routine:workout");
    expect(ex).toHaveLength(3);
    for (const b of ex) expect(mins(b)).toBeGreaterThanOrEqual(45);
    const sh = r.blocks.filter((b) => b.ref === "routine:shower");
    expect(sh).toHaveLength(7);
    for (const b of sh) expect(mins(b)).toBeGreaterThanOrEqual(12);
  });
});

describe("AC-4.4 job commute", () => {
  it("AC-4.4 a 09:00-17:00 job with a 20 min commute keeps 08:40-09:00 and 17:00-17:20 clear of other blocks", async () => {
    const db = setup();
    answer("jobs", [{ name: "Office", mode: "in_person", days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00", commuteMin: 20 }], db);
    await applyOnboarding(db, A);
    const job = goalRows(db).find((g) => g.kind === "job")!;
    const r = place(frame(db));
    for (const d of ["2026-02-02", "2026-02-03"]) {
      const lo = L(d, "08:40");
      const hi = L(d, "17:20");
      expect(r.blocks.some((b) => b.blockKey === `job:${job.id}` && ms(b.start) <= lo && ms(b.end) >= hi), `job block on ${d}`).toBe(true);
      const inside = r.blocks.filter((b) => ms(b.start) < hi && ms(b.end) > lo && b.blockKey !== `job:${job.id}` && b.blockKey !== "sleep");
      expect(inside.map((b) => `${b.title} ${b.start}`), `blocks inside widened shift on ${d}`).toEqual([]);
    }
  });
});

describe("AC-4.5 block keys", () => {
  it("AC-4.5 every placed block has a blockKey from the allowed set", async () => {
    const db = setup();
    answer("jobs", [{ name: "Office", mode: "in_person", days: ["mon", "tue", "wed"], start: "09:00", end: "17:00", commuteMin: 20 }], db);
    answer("exercise", { perWeek: 3, unit: "week", minutes: 45 }, db);
    answer("shower", { minutes: 12 }, db);
    answer("goals", [{ title: "Learn piano", kind: "long_term", estimateHours: 1.5, estimatedBy: "user" }], db);
    await applyOnboarding(db, A);
    storeDefaultRoutines(db, A); // sleep is placed only when stored (this also restores default meal windows)
    const r: PlaceResult = place(frame(db));
    expect(r.blocks.length).toBeGreaterThan(20);
    for (const b of r.blocks) expect(b.blockKey ?? "(none)", `${b.title} ${b.start}`).toMatch(KEYS);
    expect(new Set(r.blocks.map((b) => b.blockKey))).toContain("sleep");
  });
});
