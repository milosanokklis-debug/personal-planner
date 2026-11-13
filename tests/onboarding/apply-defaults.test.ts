process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};
const apply = async () => (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
const goals = async () => (await import("@/lib/goals")).listGoals(getDb(), U);

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
});
afterEach(() => { delete process.env.PLANNER_CLAUDE_BIN; });

const find = async (s: string) => (await goals()).find((g) => g.title.includes(s));

describe("apply defaults for sparse list rows", () => {

  it("AC-I4 goal with a deadline and no kind becomes one_off homework", async () => {
    const deadline = new Date(Date.now() + 56 * 864e5).toISOString().slice(0, 10);
    await answer("goals", [{ title: "Thesis", deadline }]);
    const r = await apply();
    expect(r.profile.goals?.[0].kind).toBe("one_off");
    expect(await find("Thesis")).toMatchObject({ kind: "homework", deadline });
  });

  it("AC-I4 goal without a deadline is long_term", async () => {
    await answer("goals", [{ title: "Piano" }]);
    const r = await apply();
    expect(r.profile.goals?.[0].kind).toBe("long_term");
  });
});
