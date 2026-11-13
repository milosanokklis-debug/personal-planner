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
  it("AC-E1 apply does not throw when job days/start/end/name were skipped, and creates no goal", async () => {
    await answer("jobs", [{ name: "Cafe", mode: "in_person", days: null, start: null, end: null, commuteMin: null }]);
    await expect(apply()).resolves.toBeDefined();
    expect(await active()).toHaveLength(0);
    await answer("jobs", [{ name: null, mode: "in_person", days: ["mon"], start: "09:00", end: "17:00" }]);
    await expect(apply()).resolves.toBeDefined();
    expect(await active()).toHaveLength(0);
  });

  it("AC-E1 apply does not throw when class fields were skipped, and creates no class goal", async () => {
    await answer("school", { enrolled: true, classes: [{ name: "Calc", days: null, start: null, end: null }] });
    await expect(apply()).resolves.toBeDefined();
    expect((await active()).filter((g) => g.title.startsWith("Class:"))).toHaveLength(0);
  });

  it("AC-E1 apply does not throw on null list items or skipped goal fields", async () => {
    await answer("jobs", [null]);
    await answer("school", { enrolled: true, classes: [null] });
    await answer("hobbies", [null]);
    await answer("obligations", [null]);
    await answer("goals", [null, { title: null, kind: null }]);
    await expect(apply()).resolves.toBeDefined();
    expect(await active()).toHaveLength(0);
  });

  it("AC-E2 skipping meals.X.minutes after skipping meals.X does not throw and the wizard moves on", async () => {
    const { skip } = await import("@/app/onboarding/actions");
    const { getUserProfile } = await import("@/lib/profile");
    await answer("sleep.wake", "07:00");
    await answer("sleep.bed", "23:00");
    await answer("shower.minutes", 10);
    expect((await skip("meals.breakfast")).error).toBeUndefined();
    let r: { error?: string } = {};
    await expect((async () => { r = await skip("meals.breakfast.minutes"); })()).resolves.toBeUndefined();
    expect(r.error).toBeUndefined();
    const { nextQuestion } = await import("@/lib/onboarding/engine");
    const { loadOnboardingContext } = await import("@/lib/onboarding/context");
    const next = nextQuestion((getUserProfile(getDb(), U) ?? {}) as Record<string, unknown>, loadOnboardingContext(getDb(), U));
    expect(next?.id).toBe("meals.lunch");
  });
});

describe("redo with stale subtrees", () => {
  const job = { name: "Old", mode: "in_person", days: ["mon"], start: "09:00", end: "17:00", commuteMin: 10, another: false };
  const cls = { name: "Old101", days: ["tue"], start: "10:00", end: "11:00" };

  it("AC-E3 has_job=false ignores stale jobs", async () => {
    await answer("has_job", true);
    await answer("jobs", [job]);
    await apply();
    expect((await active()).map((g) => g.title)).toContain("Old");
    await answer("has_job", false);
    await apply();
    expect((await active()).map((g) => g.title)).not.toContain("Old");
  });

  it("AC-E3 school.enrolled=false ignores stale classes", async () => {
    await answer("school", { enrolled: true, classes: [cls] });
    await apply();
    expect((await active()).map((g) => g.title)).toContain("Class: Old101");
    await answer("school.enrolled", false);
    await apply();
    expect((await active()).map((g) => g.title)).not.toContain("Class: Old101");
  });

  it("AC-E3 jobs.0.another=false ignores stale second job", async () => {
    await answer("has_job", true);
    await answer("jobs", [{ ...job, another: true }, { ...job, name: "Second" }]);
    await apply();
    expect((await active()).map((g) => g.title)).toContain("Second");
    await answer("jobs.0.another", false);
    await apply();
    expect((await active()).map((g) => g.title)).not.toContain("Second");
  });
});
