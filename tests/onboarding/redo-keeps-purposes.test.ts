process.env.DATABASE_PATH = ":memory:";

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
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la1',?,'google','g1')").run(U);
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('c1',?,'la1','e1','Gym',1)").run(U);
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('c2',?,'la1','e2','Misc',1)").run(U);
});

describe("redo setup keeps calendar purposes", () => {
  it("AC-G1 purposes stay in the profile after redoSetup and the wizard prefills them", async () => {
    const { saveAnswer, setOnboardingStatus, getUserProfile } = await import("@/lib/profile");
    saveAnswer(getDb(), U, "calendars", [
      { calendarId: "c1", purpose: "family" },
      { calendarId: "c2", purpose: "personal" },
    ], "review");
    setOnboardingStatus(getDb(), U, "completed");

    const actions = await import("@/app/onboarding/actions");
    await actions.redoSetup();
    // the wizard's "calendars" step always submits [] when the user continues (wizard.tsx proceed)
    expect(await actions.answer("calendars", [])).toEqual({});

    const profile = getUserProfile(getDb(), U);
    expect(profile?.status).toBe("in_progress");
    expect(profile?.calendars?.map((c) => c.purpose)).toEqual(["family", "personal"]);

    const { prefill } = await import("@/lib/onboarding/engine");
    const { loadOnboardingContext } = await import("@/lib/onboarding/context");
    const { purposeQuestion } = await import("@/lib/onboarding/questions");
    const ctx = loadOnboardingContext(getDb(), U);
    const got = ctx.calendars.map((c, i) => prefill(purposeQuestion(i, c), (profile ?? {}) as Record<string, unknown>, ctx)?.value);
    expect(got).toEqual(["family", "personal"]);
  });
});
