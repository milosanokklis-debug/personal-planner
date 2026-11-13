process.env.DATABASE_PATH = ":memory:";

import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { buildSummary } from "@/app/onboarding/summary";

const U = "u1";
const FAKE = join(process.cwd(), "tests/fixtures/onboarding-fake-claude.mjs");
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};
const apply = async () => (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
const goals = async () => (await import("@/lib/goals")).listGoals(getDb(), U);
const weeksOut = (w: number) => new Date(Date.now() + w * 7 * 864e5).toISOString().slice(0, 10);

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  process.env.PLANNER_CLAUDE_BIN = FAKE;
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({
    estimates: [
      { title: "Thesis", estimateHours: 40, sessionsPerWeek: 5, sessionMinutes: 65, rationale: "ai" },
      { title: "Piano", estimateHours: 40, sessionsPerWeek: 5, sessionMinutes: 65, rationale: "ai" },
    ],
  });
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
  delete process.env.FAKE_CLAUDE_OUT;
});

describe("user-typed goal hours are kept", () => {
  it("AC-J1 UI-shaped one-off goal keeps typed 12 h, estimatedBy user, schedule derived from 12 h", async () => {
    const deadline = weeksOut(8);
    await answer("goals", [{ title: "Thesis", type: "one_off", deadline, estimateHours: 12 }]);
    const r = await apply();
    expect(r.profile.goals?.[0].estimateHours).toBe(12);
    expect(r.profile.goals?.[0].estimatedBy).toBe("user");
    const g = (await goals()).find((x) => x.title === "Thesis");
    const { parseFrequency } = await import("@/lib/goals/schema");
    const f = parseFrequency(g?.frequency ?? "");
    const perWeek = f && "perWeek" in f ? f.perWeek : 0;
    const total = (perWeek * 8 * (g?.duration_min ?? 0)) / 60;
    expect(total).toBeGreaterThanOrEqual(12);
    expect(total).toBeLessThan(30);
  });

  it("AC-J2 long-term goal with typed hours keeps them and estimatedBy user", async () => {
    await answer("goals", [{ title: "Piano", type: "long_term", estimateHours: 12 }]);
    const r = await apply();
    expect(r.profile.goals?.[0].estimateHours).toBe(12);
    expect(r.profile.goals?.[0].estimatedBy).toBe("user");
  });
});

describe("summary of blank list rows", () => {
  it("AC-J3 a blank class row yields no empty entry or stray separators", () => {
    const lines = buildSummary({ school: { classes: [{ name: "" }, { name: "Math", days: ["Mon"] }, { name: "" }] } });
    const value = lines.map((l) => l.value).join("|");
    expect(value).not.toMatch(/(^|; );|;\s*$|^\s*;|;\s*;/);
    expect(value).toBe("Math (Mon)");
  });

  it("AC-J3 only blank class rows yields no line", () => {
    expect(buildSummary({ school: { classes: [{ name: "" }] } })).toEqual([]);
  });
});
