process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), redirect: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

const U = "u1";
const goals = async () => (await import("@/lib/goals")).listGoals(getDb(), U);
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};
const apply = async () => (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
const active = async () => (await goals()).filter((g) => g.active);

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent-claude";
});

describe("finish after skip", () => {

  it("AC-E1 apply does not throw on null or skipped goal fields", async () => {
    await answer("goals", [null, { title: null, kind: null }]);
    await expect(apply()).resolves.toBeDefined();
    expect(await active()).toHaveLength(0);
  });

});
