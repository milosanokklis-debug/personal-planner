// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { Wizard } from "@/components/onboarding/wizard";
import { nextQuestion } from "@/lib/onboarding/engine";
import * as Q from "@/lib/onboarding/questions";
import type { Question } from "@/lib/onboarding/questions";

// Calendar merge, onboarding: only goals and calendar connections are asked; the rest is inferred from calendars.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

const U = "u1";
const DROPPED = /^(sleep|shower|meals|exercise|jobs|school|hobbies|obligations|has_job)|purpose/;
const ctx = {
  linkedProviders: ["google", "canvas"],
  hasAcademicPeriods: true,
  calendars: [
    { id: "c1", name: "Work", provider: "google" },
    { id: "c2", name: "University classes", provider: "canvas" },
    { id: "c3", name: "Family", provider: "google" },
  ],
};

afterEach(cleanup);

describe("AC-7.1 engine asks only calendars, goals, review", () => {
  it("AC-7.1 walking the engine visits exactly calendars, goals, review", () => {
    const answers: Record<string, unknown> = {};
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      const q = nextQuestion(answers, ctx);
      if (!q) break;
      seen.push(q.id);
      if (q.id === "goals") answers.goals = [{ title: "Learn piano", kind: "long_term" }];
      else if (q.kind === "list" || q.kind === "calendars") answers[q.id] = [];
      else if (q.kind === "confirm" || q.kind === "review") answers[q.id] = true;
      else answers[q.id] = "x";
    }
    expect(seen.filter((id) => DROPPED.test(id))).toEqual([]);
    expect(seen).toEqual(["calendars", "goals", "review"]);
  });

  it("AC-7.1 the static question set has no routine or purpose questions", () => {
    expect(Object.keys(Q.QUESTIONS).filter((id) => DROPPED.test(id))).toEqual([]);
    expect(Object.keys(Q.QUESTIONS).sort()).toEqual(["calendars", "goals", "review"]);
    expect("purposeQuestion" in Q).toBe(false);
    expect("jobQuestion" in Q).toBe(false);
  });
});

describe("AC-7.2 apply ignores stale routine answers", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
    process.env.PLANNER_CLAUDE_BIN = join(process.cwd(), "tests/fixtures/does-not-exist-claude");
    delete process.env.FAKE_CLAUDE_OUT;
  });
  afterEach(() => {
    delete process.env.PLANNER_CLAUDE_BIN;
  });

  it("AC-7.2 applyOnboarding creates only the stated goals and writes no routines or sleep", async () => {
    const { saveAnswer } = await import("@/lib/profile");
    const save = (p: string, v: unknown) => saveAnswer(getDb(), U, p, v, "next");
    save("sleep.wake", "07:00");
    save("sleep.bed", "23:00");
    save("shower.minutes", 10);
    save("meals.breakfast", { time: "08:00", minutes: 20 });
    save("meals.lunch", "dont_care");
    save("exercise.unit", "week");
    save("exercise.perWeek", 3);
    save("exercise.minutes", 45);
    save("jobs", [{ name: "Office", mode: "in_person", days: ["mon", "tue"], start: "09:00", end: "17:00", commuteMin: 20 }]);
    save("hobbies", [{ name: "Chess", perWeek: 2, minutes: 30 }]);
    save("obligations", [{ name: "Freelance", perWeek: 1, minutes: 120 }]);
    save("goals", [{ title: "Learn piano", kind: "long_term" }]);

    const { applyOnboarding } = await import("@/lib/onboarding/apply");
    await applyOnboarding(getDb(), U);

    const { listGoals } = await import("@/lib/goals");
    const gs = listGoals(getDb(), U);
    expect(gs.map((g) => g.title)).toEqual(["Learn piano"]);
    expect(gs.filter((g) => ["job", "class", "hobby", "obligation"].includes(String(g.kind)))).toEqual([]);

    const { getStoredProfile } = await import("@/lib/memory/profile");
    const stored = getStoredProfile(getDb(), U);
    expect(stored.routines).toBeUndefined();
    expect("sleep" in stored).toBe(false);
  });
});

describe("AC-7.3 wizard shows only calendars, goals, review", () => {
  const actions = () => ({
    answer: vi.fn(async () => {}),
    back: vi.fn(async () => {}),
    skip: vi.fn(async () => {}),
    skipAll: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
  });
  const ui = (question: Question | null, a = actions()) => createElement(Wizard, { question, prefill: null, progress: 0.5, canBack: true, actions: a });

  it("AC-7.3 the three stages render calendars step, goals list and the review Finish", () => {
    const answers: Record<string, unknown> = {};
    const a = actions();
    const shown: string[] = [];

    const q1 = nextQuestion(answers, ctx);
    shown.push(q1?.id ?? "null");
    const first = render(ui(q1, a));
    expect(screen.getByText(/connect google/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(a.answer).toHaveBeenCalledWith("calendars", []);
    first.unmount();
    answers.calendars = [];

    const q2 = nextQuestion(answers, ctx);
    shown.push(q2?.id ?? "null");
    const second = render(ui(q2, a));
    expect(q2?.kind).toBe("list");
    expect(screen.getByRole("heading", { name: q2?.prompt ?? "?" })).toBeTruthy();
    second.unmount();
    answers.goals = [{ title: "Learn piano", kind: "long_term" }];

    const q3 = nextQuestion(answers, ctx);
    expect(q3).not.toBeNull();
    shown.push(q3?.id ?? "null");
    render(ui(q3, a));
    fireEvent.click(screen.getByRole("button", { name: /finish/i }));
    expect(a.finish).toHaveBeenCalled();
    expect(shown).toEqual(["calendars", "goals", "review"]);
  });
});
