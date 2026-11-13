process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test" }),
}));
vi.mock("@/components/onboarding/wizard", () => ({ Wizard: () => null }));
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la1',?,'google','g1')").run(U);
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('c1',?,'la1','e1','Work cal',1)").run(U);
  process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
  redirectMock.mockClear();
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
});

describe("onboarding guards", () => {
  it("saveAnswer on a job index past the end throws and leaves jobs unset", async () => {
    const { saveAnswer, getUserProfile } = await import("@/lib/profile");
    const db = getDb();
    expect(() => saveAnswer(db, U, "jobs.5.name", "Office", "jobs.5.mode")).toThrow("invalid questionId: jobs.5.name");
    expect(getUserProfile(db, U)?.jobs).toBeUndefined();
  });

  it("saveAnswer accepts jobs.0 then jobs.1 (append) and reads back two jobs", async () => {
    const { saveAnswer, getUserProfile } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "jobs.0.name", "Office", "jobs.0.mode");
    saveAnswer(db, U, "jobs.1.name", "Gym", "jobs.1.mode");
    const jobs = getUserProfile(db, U)?.jobs;
    expect(jobs).toHaveLength(2);
    expect(jobs?.[1]).toMatchObject({ name: "Gym" });
  });

  it("answer meals.lunch.minutes with no lunch time stored returns an error", async () => {
    const { answer } = await import("@/app/onboarding/actions");
    const { getUserProfile } = await import("@/lib/profile");
    const db = getDb();
    const r = await answer("meals.lunch.minutes", 20);
    expect(r).toEqual({ error: "Answer the time first" });
    expect(getUserProfile(db, U)?.meals?.lunch).toBeUndefined();
  });
});
