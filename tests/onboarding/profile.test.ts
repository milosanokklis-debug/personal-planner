process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const job = { name: "Office", mode: "in_person" as const, days: ["mon"], start: "09:00", end: "17:00", commuteMin: 30 };

beforeEach(() => {
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
});

describe("onboarding profile store", () => {
  it("AC-1.1 fresh user has null profile and not-started state", async () => {
    const { getUserProfile, getOnboardingState } = await import("@/lib/profile");
    const db = getDb();
    expect(getUserProfile(db, U)).toBeNull();
    expect(getOnboardingState(db, U).started).toBe(false);
  });

  it("AC-1.1 a fresh second user is unaffected by another user's answers", async () => {
    const { getUserProfile, saveAnswer, getOnboardingState } = await import("@/lib/profile");
    const db = getDb();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u2", "sub-u2", "u2@x.test");
    saveAnswer(db, U, "sleep.wake", "07:00", "sleep.bed");
    expect(getUserProfile(db, U)?.sleep?.wake).toBe("07:00");
    expect(getUserProfile(db, "u2")).toBeNull();
    expect(getOnboardingState(db, "u2").started).toBe(false);
  });

  it("AC-1.1 reading state does not lazily create a profile row", async () => {
    const { getUserProfile, getOnboardingState } = await import("@/lib/profile");
    const db = getDb();
    const s = getOnboardingState(db, U);
    expect(s.status).toBeNull();
    expect(s.currentStep).toBeNull();
    expect(getUserProfile(db, U)).toBeNull();
  });

  it("AC-1.2 saved wake time and in-person job appear in the typed profile", async () => {
    const { getUserProfile, saveAnswer, getOnboardingState } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "sleep.bed");
    saveAnswer(db, U, "jobs", [job], "school");
    const p = getUserProfile(db, U);
    expect(p?.version).toBe(1);
    expect(p?.sleep?.wake).toBe("07:00");
    expect(p?.jobs?.[0].mode).toBe("in_person");
    expect(p?.jobs?.[0].commuteMin).toBe(30);
    const s = getOnboardingState(db, U);
    expect(s.status).toBe("in_progress");
    expect(s.started).toBe(true);
    expect(s.currentStep).toBe("school");
  });

  it("AC-1.3 resetForRedo returns to in_progress and keeps answers", async () => {
    const { getUserProfile, saveAnswer, setOnboardingStatus, resetForRedo, getOnboardingState } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "done");
    setOnboardingStatus(db, U, "completed");
    expect(getUserProfile(db, U)?.status).toBe("completed");
    resetForRedo(db, U, null);
    expect(getOnboardingState(db, U).status).toBe("in_progress");
    expect(getUserProfile(db, U)?.status).toBe("in_progress");
    expect(getUserProfile(db, U)?.sleep?.wake).toBe("07:00");
  });

  it("AC-1.4 corrupted answers JSON yields an empty profile without throwing", async () => {
    const { getUserProfile, saveAnswer } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "x");
    db.prepare("UPDATE onboarding_profile SET answers=? WHERE user_id=?").run("{not json", U);
    let p: ReturnType<typeof getUserProfile> | undefined;
    expect(() => {
      p = getUserProfile(db, U);
    }).not.toThrow();
    expect(p).toMatchObject({ version: 1, status: "in_progress" });
    expect(p?.sleep).toBeUndefined();
    expect(p?.jobs ?? []).toEqual([]);
  });

  it("AC-1.4 valid JSON of the wrong shape yields an empty profile without throwing", async () => {
    const { getUserProfile, saveAnswer } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "sleep.wake", "07:00", "x");
    for (const bad of ["null", "[]", '"str"']) {
      db.prepare("UPDATE onboarding_profile SET answers=? WHERE user_id=?").run(bad, U);
      let p: ReturnType<typeof getUserProfile> | undefined;
      expect(() => {
        p = getUserProfile(db, U);
      }).not.toThrow();
      expect(p).toMatchObject({ version: 1 });
      expect(p?.sleep).toBeUndefined();
    }
  });

  it("AC-1.4 goal ids round-trip and corrupt goal_ids reads as empty", async () => {
    const { getWizardGoalIds, setWizardGoalIds, saveAnswer } = await import("@/lib/profile");
    const db = getDb();
    expect(getWizardGoalIds(db, U)).toEqual({});
    setWizardGoalIds(db, U, { a: "id1" });
    expect(getWizardGoalIds(db, U)).toEqual({ a: "id1" });
    saveAnswer(db, U, "sleep.wake", "07:00", "x");
    db.prepare("UPDATE onboarding_profile SET goal_ids=? WHERE user_id=?").run("{bad", U);
    expect(getWizardGoalIds(db, U)).toEqual({});
  });
});
