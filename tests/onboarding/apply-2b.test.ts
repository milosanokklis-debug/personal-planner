process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const fixture = (n: string) => join(process.cwd(), "tests/fixtures", n);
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
  process.env.PLANNER_CLAUDE_BIN = fixture("does-not-exist-claude");
  delete process.env.FAKE_CLAUDE_OUT;
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
  delete process.env.FAKE_CLAUDE_OUT;
});

describe("onboarding apply 2b", () => {

  it("AC-2b.3 a wizard goal the user set active=0 stays 0 when apply runs again with the same answers", async () => {
    await answer("goals", [{ title: "Guitar", kind: "long_term" }]);
    await apply();
    const { updateGoal, getGoal } = await import("@/lib/goals");
    const g = (await goals()).find((x) => x.title.includes("Guitar"));
    expect(g).toBeDefined();
    const id = g?.id as string;
    updateGoal(getDb(), U, id, { active: 0 });
    await apply();
    expect(getGoal(getDb(), U, id)?.active).toBe(0);
  });

  for (const [label, bin] of [
    ["exits 1", "onboarding-fake-claude-fail.mjs"],
    ["prints bad JSON", "onboarding-fake-claude-badjson.mjs"],
  ]) {
    it(`AC-2b.5 fake CLI ${label}: apply finishes and estimatedBy is default`, async () => {
      process.env.PLANNER_CLAUDE_BIN = fixture(bin);
      const deadline = weeksOut(8);
      await answer("goals", [{ title: "LSAT", kind: "one_off", deadline, estimatedBy: "ai" }]);
      const r = await apply();
      expect(r.profile.goals?.[0].estimatedBy).toBe("default");
      expect((await goals()).some((g) => g.deadline === deadline)).toBe(true);
    });
  }

});
