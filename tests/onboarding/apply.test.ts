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
    await answer("goals", [{ title: "Guitar", kind: "long_term" }, { title: "LSAT", kind: "one_off", deadline: weeksOut(8), estimatedBy: "default" }]);
    await apply();
    // mine + two goals
    expect((await goals()).length).toBe(3);
    await apply();
    expect((await goals()).length).toBe(3);
    expect(getGoal(getDb(), U, created.id)).toEqual(mine);
  });

  it("AC-3.4 removing a goal on redo deactivates its goal", async () => {
    await answer("goals", [{ title: "Guitar", kind: "long_term" }, { title: "Chess", kind: "long_term" }]);
    const first = await apply();
    const chessId = (await goals()).find((g) => g.title.includes("Chess"))?.id as string;
    expect(Object.keys(first.goalIds).length).toBeGreaterThan(0);
    const second = await apply();
    expect(second.goalIds).toEqual(first.goalIds);
    const totalBefore = (await goals()).length;
    await answer("goals", [{ title: "Guitar", kind: "long_term" }]);
    await apply();
    const { getGoal } = await import("@/lib/goals");
    expect((await goals()).length).toBe(totalBefore);
    expect(getGoal(getDb(), U, chessId)?.active).toBe(0);
    expect((await goals()).find((g) => g.title.includes("Guitar"))?.active).toBe(1);
  });

});
