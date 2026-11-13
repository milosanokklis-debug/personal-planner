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


const shifts = async () => (await active()).flatMap((g) => (g.constraints ?? []).filter((c) => c.type === "shift").map(() => g.title));
const base = { name: "Cafe", days: ["mon"], start: "09:00", end: "17:00", commuteMin: 10 };

describe("stale branches are not applied", () => {
  it("AC-F1 school.enrolled null ignores classes", async () => {
    await answer("school", { enrolled: null, classes: [{ name: "Calc", days: ["tue"], start: "10:00", end: "11:00" }] });
    await apply();
    expect((await active()).filter((g) => g.title.startsWith("Class:"))).toHaveLength(0);
  });

  it("AC-F1 school.enrolled false ignores classes", async () => {
    await answer("school", { enrolled: false, classes: [{ name: "Calc", days: ["tue"], start: "10:00", end: "11:00" }] });
    await apply();
    expect((await active()).filter((g) => g.title.startsWith("Class:"))).toHaveLength(0);
  });

  it("AC-F2 job mode skipped (null) builds no shift constraint from stale fields", async () => {
    await answer("has_job", true);
    await answer("jobs", [{ ...base, mode: "in_person" }]);
    await apply();
    expect(await shifts()).toHaveLength(1);
    await answer("jobs", [{ ...base, mode: null }]);
    await apply();
    expect(await shifts()).toHaveLength(0);
  });

  it("AC-F2 remote with schedule not rigid builds no shift from stale days/start/end", async () => {
    await answer("has_job", true);
    await answer("jobs", [{ ...base, mode: "remote", schedule: null }]);
    await apply();
    expect(await shifts()).toHaveLength(0);
    await answer("jobs", [{ ...base, mode: "remote", schedule: "async" }]);
    await apply();
    expect(await shifts()).toHaveLength(0);
  });

  it("AC-F2 remote rigid, in_person and hybrid still build shifts", async () => {
    await answer("has_job", true);
    for (const j of [{ mode: "remote", schedule: "rigid" }, { mode: "in_person" }, { mode: "hybrid", inPersonDays: ["mon"] }]) {
      await answer("jobs", [{ ...base, ...j }]);
      await apply();
      expect(await shifts()).toHaveLength(1);
    }
  });
});
