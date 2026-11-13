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
  it("AC-I2 name-only hobby becomes 2x/week for 60 min", async () => {
    await answer("hobbies", [{ name: "Chess" }]);
    await apply();
    expect(await find("Chess")).toMatchObject({ frequency: "2x/week", duration_min: 60 });
  });

  it("AC-I2 name-only obligation becomes 1x/week for 120 min", async () => {
    await answer("obligations", [{ name: "Freelance" }]);
    await apply();
    expect(await find("Freelance")).toMatchObject({ frequency: "1x/week", duration_min: 120 });
  });

  it("AC-I3 name-only class becomes an unconstrained goal noting times not set", async () => {
    await answer("school.classes", [{ name: "Biology" }]);
    await apply();
    const g = await find("Biology");
    expect(g?.title).toBe("Class: Biology");
    expect((g?.constraints ?? []).some((c) => c.type === "shift")).toBe(false);
    expect(g?.notes).toMatch(/times not set/i);
  });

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
