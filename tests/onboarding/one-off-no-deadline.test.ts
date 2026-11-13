process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
});
afterEach(() => { delete process.env.PLANNER_CLAUDE_BIN; });

describe("goal kind without a deadline", () => {
  it("AC-I6 a one_off goal with no deadline becomes a long_term (personal) goal", async () => {
    const { saveAnswer } = await import("@/lib/profile");
    saveAnswer(getDb(), U, "goals", [{ title: "Read more", kind: "one_off" }], "next");
    await (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
    const g = (await (await import("@/lib/goals")).listGoals(getDb(), U)).find((x) => x.title === "Read more");
    expect(g).toMatchObject({ kind: "personal" });
    expect(g?.deadline ?? null).toBeNull();
  });
});
