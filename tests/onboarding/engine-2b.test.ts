process.env.DATABASE_PATH = ":memory:";

import { describe, expect, it } from "vitest";

type Answers = Record<string, unknown>;
type Cal = { id: string; name: string | null; provider: string };
type Ctx = { linkedProviders: string[]; calendars: Cal[]; hasAcademicPeriods: boolean };

const ctx0: Ctx = { linkedProviders: [], calendars: [], hasAcademicPeriods: false };

const next = async (a: Answers, ctx: Ctx = ctx0) => {
  const { nextQuestion } = await import("@/lib/onboarding/engine");
  return nextQuestion(a, ctx as Parameters<typeof nextQuestion>[1]);
};

const base: Answers = {
  sleep: { wake: "07:00", bed: "23:00" },
  shower: { minutes: 10 },
  meals: { breakfast: "dont_care", lunch: "dont_care", dinner: "dont_care" },
};

describe("onboarding engine 2b", () => {
  it("AC-2b.1 exercise.unit (choice day|week) is asked after the meals, before perDay/perWeek", async () => {
    const q = await next(base);
    expect(q?.id).toBe("exercise.unit");
    expect(q?.kind).toBe("choice");
    expect(q?.options?.map((o) => o.value)).toEqual(["day", "week"]);
  });

  it("AC-2b.1 unit day asks exercise.perDay, unit week asks exercise.perWeek", async () => {
    expect((await next({ ...base, exercise: { unit: "day" } }))?.id).toBe("exercise.perDay");
    expect((await next({ ...base, exercise: { unit: "week" } }))?.id).toBe("exercise.perWeek");
    expect((await next({ ...base, exercise: { unit: "day", perDay: 1 } }))?.id).toBe("exercise.minutes");
  });

  it("AC-2b.2 a stored invalid job mode (boat) is not answered: nextQuestion returns jobs.0.mode", async () => {
    const a: Answers = { ...base, exercise: { unit: "week", perWeek: 2, minutes: 30 }, has_job: true, jobs: [{ name: "Acme", mode: "boat" }] };
    expect((await next(a))?.id).toBe("jobs.0.mode");
  });

  it("AC-2b.4 calendar with null name: prefill and the purpose question do not throw", async () => {
    const cal: Cal = { id: "c1", name: null, provider: "google" };
    const ctx: Ctx = { ...ctx0, calendars: [cal] };
    const { purposeQuestion } = await import("@/lib/onboarding/questions");
    const { prefill } = await import("@/lib/onboarding/engine");
    const make = () => purposeQuestion(0, cal as unknown as Parameters<typeof purposeQuestion>[1]);
    expect(make).not.toThrow();
    expect(make().prompt).not.toMatch(/null/);
    expect(() => prefill(make(), { jobs: [{ name: "Acme" }] }, ctx as Parameters<typeof prefill>[2])).not.toThrow();
  });
});
