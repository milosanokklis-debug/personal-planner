process.env.DATABASE_PATH = ":memory:";

import { describe, expect, it } from "vitest";

type Answers = Record<string, unknown>;
type Ctx = { linkedProviders: string[]; calendars: { id: string; name: string; provider: string }[]; hasAcademicPeriods: boolean };

const ctx0: Ctx = { linkedProviders: [], calendars: [], hasAcademicPeriods: false };

async function pf(id: string, a: Answers = {}, ctx: Ctx = ctx0) {
  const { prefill } = await import("@/lib/onboarding/engine");
  return prefill({ id, prompt: "", kind: "time" } as never, a, ctx);
}

describe("meals prefill from stored answers", () => {
  it("stored {time, minutes} meal prefills its time, not guessed; bare string still prefills as before", async () => {
    expect(await pf("meals.lunch", { meals: { lunch: { time: "12:30", minutes: 25 } } })).toEqual({ value: "12:30", guessed: false });
    expect(await pf("meals.lunch", { meals: { lunch: "13:00" } })).toEqual({ value: "13:00", guessed: false });
  });
});
