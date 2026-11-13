process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent-claude";
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
});

describe("AC-K3 long-term goal with user hours", () => {
  it("AC-K3 1 user hour gives a weekly 60 min session derived from the hours", async () => {
    await answer("goals", [{ title: "Piano", kind: "long_term", estimateHours: 1, estimatedBy: "user" }]);
    await (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
    const g = (await (await import("@/lib/goals")).listGoals(getDb(), U)).find((x) => x.title === "Piano");
    expect(g?.frequency).toBe("weekly");
    expect(g?.duration_min).toBe(60);
  });

  it("AC-K3 10 user hours gives a weekly session between 60 and 120 min", async () => {
    await answer("goals", [{ title: "Piano", kind: "long_term", estimateHours: 10, estimatedBy: "user" }]);
    await (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
    const g = (await (await import("@/lib/goals")).listGoals(getDb(), U)).find((x) => x.title === "Piano");
    expect(g?.frequency).toBe("weekly");
    expect(g?.duration_min).toBeGreaterThanOrEqual(60);
    expect(g?.duration_min).toBeLessThanOrEqual(120);
  });
});
