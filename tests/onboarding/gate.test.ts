process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test" }),
}));
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));

beforeEach(() => {
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  redirectMock.mockClear();
});

describe("onboarding gate", () => {
  it("AC-5.1 no onboarding row needs onboarding", async () => {
    const { needsOnboarding } = await import("@/lib/onboarding/gate");
    expect(needsOnboarding(getDb(), U)).toBe(true);
  });

  it("AC-5.1 in_progress needs onboarding", async () => {
    const { needsOnboarding } = await import("@/lib/onboarding/gate");
    const { saveAnswer } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "sleep.bed");
    expect(needsOnboarding(db, U)).toBe(true);
  });

  it("AC-5.1 completed and skipped do not need onboarding", async () => {
    const { needsOnboarding } = await import("@/lib/onboarding/gate");
    const { setOnboardingStatus } = await import("@/lib/profile");
    const db = getDb();
    setOnboardingStatus(db, U, "completed");
    expect(needsOnboarding(db, U)).toBe(false);
    setOnboardingStatus(db, U, "skipped");
    expect(needsOnboarding(db, U)).toBe(false);
  });

  it("AC-5.2 redoSetup reopens a completed profile, keeps answers, redirects to /onboarding?redo", async () => {
    const { saveAnswer, setOnboardingStatus, getOnboardingState, getUserProfile } = await import("@/lib/profile");
    const { redoSetup } = await import("@/app/onboarding/actions");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "sleep.bed");
    setOnboardingStatus(db, U, "completed");
    await redoSetup().catch(() => {});
    expect(redirectMock).toHaveBeenCalledWith("/onboarding?redo");
    expect(getOnboardingState(db, U).status).toBe("in_progress");
    expect(getUserProfile(db, U)?.sleep?.wake).toBe("07:00");
  });
});
