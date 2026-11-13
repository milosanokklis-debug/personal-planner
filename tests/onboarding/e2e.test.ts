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

const weeksOut = (w: number) => new Date(Date.now() + w * 7 * 864e5).toISOString().slice(0, 10);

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

/** Value for a question, by id/kind. */
function valueFor(q: { id: string; kind: string; options?: { value: string }[] }): unknown {
  switch (q.id) {
    case "has_job":
      return true;
    case "school.enrolled":
      return false;
    case "hobbies":
      return [{ name: "Guitar", perWeek: 3, minutes: 30 }];
    case "goals":
      return [{ title: "LSAT", kind: "one_off", deadline: weeksOut(8), estimatedBy: "default" }];
    case "obligations":
    case "school.classes":
      return [];
    case "jobs.0.name":
      return "Office";
    case "jobs.0.mode":
      return "in_person";
    case "exercise.unit":
      return "week";
  }
  if (/^jobs\.\d+\.another$/.test(q.id)) return false;
  if (/^calendars\.\d+\.purpose$/.test(q.id)) return "work";
  if (q.id === "calendars") return [];
  switch (q.kind) {
    case "time":
      return /bed/.test(q.id) ? "23:00" : /jobs\.\d+\.end/.test(q.id) ? "17:00" : /breakfast/.test(q.id) ? "08:00" : q.id === "sleep.wake" ? "07:00" : /lunch/.test(q.id) ? "12:30" : /dinner/.test(q.id) ? "19:00" : "09:00";
    case "minutes":
      return 30;
    case "multi-day":
      return ["mon", "tue", "wed", "thu", "fri"];
    case "choice":
      return q.options?.[0]?.value;
    case "text":
      return "x";
    case "confirm":
      return false;
    default:
      return [];
  }
}

async function driveToReview() {
  const { answer } = await import("@/app/onboarding/actions");
  const { loadOnboardingContext } = await import("@/lib/onboarding/context");
  const { nextQuestion } = await import("@/lib/onboarding/engine");
  const { getUserProfile } = await import("@/lib/profile");
  const db = getDb();
  const errors: string[] = [];
  let last = "";
  for (let i = 0; i < 80; i++) {
    const ctx = loadOnboardingContext(db, U);
    const q = nextQuestion((getUserProfile(db, U) ?? {}) as Record<string, unknown>, ctx);
    if (!q || q.kind === "review") return { reached: true, errors, last };
    last = q.id;
    const r = await answer(q.id, valueFor(q));
    if (r.error) {
      errors.push(`${q.id}: ${r.error}`);
      return { reached: false, errors, last };
    }
  }
  return { reached: false, errors, last };
}

describe("onboarding e2e", () => {
  it("AC-5b.1 saving jobs.0.name and jobs.0.mode reads back jobs as an array of length 1", async () => {
    const { saveAnswer, getUserProfile } = await import("@/lib/profile");
    const db = getDb();
    saveAnswer(db, U, "jobs.0.name", "Office", "jobs.0.mode");
    saveAnswer(db, U, "jobs.0.mode", "in_person", "jobs.0.days");
    const jobs = getUserProfile(db, U)?.jobs;
    expect(Array.isArray(jobs)).toBe(true);
    expect(jobs).toHaveLength(1);
  });

  it("AC-5b.1 a stored row with jobs as an indexed object reads back as an array", async () => {
    const { getUserProfile } = await import("@/lib/profile");
    const db = getDb();
    db.prepare("INSERT INTO onboarding_profile(user_id, answers) VALUES(?,?)").run(U, JSON.stringify({ jobs: { "0": { name: "Office", mode: "in_person" } } }));
    const jobs = getUserProfile(db, U)?.jobs;
    expect(Array.isArray(jobs)).toBe(true);
    expect(jobs).toHaveLength(1);
  });

  it("AC-5b.2 answering every question then finish completes with a job goal and jobs array", async () => {
    const { finish } = await import("@/app/onboarding/actions");
    const { getOnboardingState, getUserProfile } = await import("@/lib/profile");
    const { listGoals } = await import("@/lib/goals");
    const db = getDb();
    const run = await driveToReview();
    expect(run.errors).toEqual([]);
    expect(run.reached).toBe(true);
    await finish().catch(() => {});
    expect(getOnboardingState(db, U).status).toBe("completed");
    expect(listGoals(db, U).some((g) => g.kind === "job")).toBe(true);
    expect(Array.isArray(getUserProfile(db, U)?.jobs)).toBe(true);
  });

  it("AC-5b.3 after redoSetup the real onboarding page renders sleep.wake with the saved value prefilled", async () => {
    const { redoSetup } = await import("@/app/onboarding/actions");
    const { default: OnboardingPage } = await import("@/app/onboarding/page");
    const { getOnboardingState, setOnboardingStatus } = await import("@/lib/profile");
    const db = getDb();
    await driveToReview();
    setOnboardingStatus(db, U, "completed");
    await redoSetup().catch(() => {});
    const el = (await OnboardingPage({ searchParams: Promise.resolve({ redo: "" }) })) as { props: { question: { id: string }; prefill: unknown } };
    expect(getOnboardingState(db, U).status).toBe("in_progress");
    expect(el.props.question.id).toBe("sleep.wake");
    expect(el.props.prefill).toEqual({ value: "07:00", guessed: false });
  });
});
