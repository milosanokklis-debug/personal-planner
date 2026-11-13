process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

vi.mock("next/navigation", () => ({ redirect: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

const U = "u1";

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
});

describe("goals typed in the wizard list editor", () => {
  it("AC-H1 a goal answered as {name} (the UI shape) ends up as a goal titled by that name", async () => {
    const actions = await import("@/app/onboarding/actions");
    const { applyOnboarding } = await import("@/lib/onboarding/apply");
    const { listGoals } = await import("@/lib/goals");
    expect(await actions.answer("goals", [{ name: "Learn piano" }])).toEqual({});
    await applyOnboarding(getDb(), U);
    expect(listGoals(getDb(), U).some((g) => g.title === "Learn piano")).toBe(true);
  });
});
