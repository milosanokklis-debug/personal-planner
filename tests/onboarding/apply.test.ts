process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const FAKE = join(process.cwd(), "tests/fixtures/onboarding-fake-claude.mjs");
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};
const apply = async () => (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
const goals = async () => (await import("@/lib/goals")).listGoals(getDb(), U);
const weeksOut = (w: number) => new Date(Date.now() + w * 7 * 864e5).toISOString().slice(0, 10);

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
  delete process.env.FAKE_CLAUDE_OUT;
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
  delete process.env.FAKE_CLAUDE_OUT;
});

describe("onboarding apply", () => {
  it("AC-3.1 wake 07:00 and bed 23:00 give planner sleep 23:00-07:00", async () => {
    await answer("sleep.wake", "07:00");
    await answer("sleep.bed", "23:00");
    await apply();
    const { getProfile } = await import("@/lib/memory/profile");
    expect(getProfile(getDb(), U).sleep).toMatchObject({ start: "23:00", end: "07:00" });
    await answer("sleep.wake", "06:30");
    await answer("sleep.bed", "22:15");
    await apply();
    expect(getProfile(getDb(), U).sleep).toMatchObject({ start: "22:15", end: "06:30" });
  });

  it("AC-3.2 in-person job Mon-Fri creates exactly one job goal with a shift on days 0-4", async () => {
    await answer("jobs", [{ name: "Office", mode: "in_person", days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00", commuteMin: 30 }]);
    await apply();
    const jobs = (await goals()).filter((g) => g.kind === "job");
    expect(jobs).toHaveLength(1);
    const shift = jobs[0].constraints?.find((c) => c.type === "shift");
    expect(shift).toBeDefined();
    expect(shift && shift.type === "shift" ? [...shift.days].sort() : []).toEqual([0, 1, 2, 3, 4]);
  });

  it("AC-3.3 one-off LSAT with CLI returning 40h gets deadline and enough sessions, estimatedBy ai", async () => {
    // Assumed estimator output shape: {estimates:[{title, estimateHours, sessionsPerWeek, sessionMinutes, rationale}]}
    process.env.PLANNER_CLAUDE_BIN = FAKE;
    process.env.FAKE_CLAUDE_OUT = JSON.stringify({
      estimates: [{ title: "LSAT", estimateHours: 40, sessionsPerWeek: 5, sessionMinutes: 65, rationale: "test" }],
    });
    const deadline = weeksOut(8);
    await answer("goals", [{ title: "LSAT", kind: "one_off", deadline, estimatedBy: "default" }]);
    const r = await apply();
    const g = (await goals()).find((x) => x.deadline === deadline);
    expect(g).toBeDefined();
    const { parseFrequency } = await import("@/lib/goals/schema");
    const f = parseFrequency(g?.frequency ?? "");
    const perWeek = f && "perWeek" in f ? f.perWeek : 0;
    expect((perWeek * 8 * (g?.duration_min ?? 0)) / 60).toBeGreaterThanOrEqual(40);
    expect(r.profile.goals?.[0].estimatedBy).toBe("ai");
    expect(r.profile.goals?.[0].estimateHours).toBe(40);
  });

  it("AC-3.3 with the CLI missing the fallback estimate is used and estimatedBy is default", async () => {
    const deadline = weeksOut(8);
    await answer("goals", [{ title: "LSAT", kind: "one_off", deadline, estimatedBy: "ai" }]);
    const r = await apply();
    expect(r.profile.goals?.[0].estimatedBy).toBe("default");
    expect((await goals()).some((g) => g.deadline === deadline)).toBe(true);
    expect(r.profile.goals?.[0].estimateHours).toBeGreaterThan(0);
    const g = (await goals()).find((x) => x.deadline === deadline);
    const { parseFrequency } = await import("@/lib/goals/schema");
    const f = parseFrequency(g?.frequency ?? "");
    expect(f && "perWeek" in f ? f.perWeek : 0).toBeGreaterThan(0);
    expect(g?.duration_min ?? 0).toBeGreaterThan(0);
  });

  it("AC-3.4 applying twice keeps the goal count and leaves user goals alone", async () => {
    const { createGoal } = await import("@/lib/goals");
    const created = createGoal(getDb(), U, { kind: "personal", title: "Mine" });
    const { getGoal } = await import("@/lib/goals");
    const mine = getGoal(getDb(), U, created.id);
    await answer("jobs", [{ name: "Office", mode: "in_person", days: ["mon", "tue"], start: "09:00", end: "17:00", commuteMin: 30 }]);
    await answer("hobbies", [{ name: "Guitar", perWeek: 3, minutes: 30 }]);
    await answer("goals", [{ title: "LSAT", kind: "one_off", deadline: weeksOut(8), estimatedBy: "default" }]);
    await apply();
    // mine + job + hobby + goal
    expect((await goals()).length).toBe(4);
    await apply();
    expect((await goals()).length).toBe(4);
    expect(getGoal(getDb(), U, created.id)).toEqual(mine);
  });

  it("AC-3.4 removing a hobby on redo deactivates its goal", async () => {
    await answer("hobbies", [{ name: "Guitar", perWeek: 3, minutes: 30 }, { name: "Chess", perWeek: 2, minutes: 45 }]);
    const first = await apply();
    const chessId = (await goals()).find((g) => g.title.includes("Chess"))?.id as string;
    expect(Object.keys(first.goalIds).length).toBeGreaterThan(0);
    const second = await apply();
    expect(second.goalIds).toEqual(first.goalIds);
    const totalBefore = (await goals()).length;
    await answer("hobbies", [{ name: "Guitar", perWeek: 3, minutes: 30 }]);
    await apply();
    const { getGoal } = await import("@/lib/goals");
    expect((await goals()).length).toBe(totalBefore);
    expect(getGoal(getDb(), U, chessId)?.active).toBe(0);
    expect((await goals()).find((g) => g.title.includes("Guitar"))?.active).toBe(1);
  });

  it("AC-3.5 lunch dont_care keeps the default lunch routine", async () => {
    await answer("meals.breakfast", { time: "10:00", minutes: 30 });
    await answer("meals.lunch", "dont_care");
    await apply();
    const { getProfile, DEFAULT_PROFILE } = await import("@/lib/memory/profile");
    const b = getProfile(getDb(), U).routines.breakfast;
    expect(b).not.toEqual(DEFAULT_PROFILE.routines.breakfast);
    expect(b.start <= "10:00" && b.end >= "10:30").toBe(true);
    expect(getProfile(getDb(), U).routines.lunch).toEqual(DEFAULT_PROFILE.routines.lunch);
  });

  it("AC-3.x calendar with purpose ignore gets included=0 and sync_token NULL", async () => {
    const db = getDb();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la1',?,'google','g1')").run(U);
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included,sync_token) VALUES('c1',?,'la1','e1','Noise',1,'tok')").run(U);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u2','sub-u2','u2@x.test')").run();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la2','u2','google','g2')").run();
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included,sync_token) VALUES('c2','u2','la2','e2','Other',1,'tok2')").run();
    await answer("calendars", [{ calendarId: "c1", purpose: "ignore" }]);
    await apply();
    expect(db.prepare("SELECT included, sync_token FROM calendars WHERE id='c1'").get()).toEqual({ included: 0, sync_token: null });
    expect(db.prepare("SELECT included, sync_token FROM calendars WHERE id='c2'").get()).toEqual({ included: 1, sync_token: "tok2" });
  });
});
