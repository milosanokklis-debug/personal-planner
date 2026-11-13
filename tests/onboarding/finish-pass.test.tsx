// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { Wizard } from "@/components/onboarding/wizard";
import { CalendarsStep } from "@/components/onboarding/calendars-step";
import { QuestionInput } from "@/components/onboarding/question-input";
import { jobQuestion, purposeQuestion, QUESTIONS, type Question } from "@/lib/onboarding/questions";
import { buildSummary } from "@/app/onboarding/summary";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

afterEach(cleanup);

const U = "u1";
const actions = () => ({
  answer: vi.fn(async () => {}),
  back: vi.fn(async () => {}),
  skip: vi.fn(async () => {}),
  skipAll: vi.fn(async () => {}),
  finish: vi.fn(async () => {}),
});
const wiz = (q: Question) => <Wizard question={q} prefill={null} progress={0.3} canBack actions={actions()} />;

const goals = async () => (await import("@/lib/goals")).listGoals(getDb(), U);
const answer = async (path: string, value: unknown) => {
  const { saveAnswer } = await import("@/lib/profile");
  saveAnswer(getDb(), U, path, value, "next");
};
const apply = async () => (await import("@/lib/onboarding/apply")).applyOnboarding(getDb(), U);
const shiftOf = (g: { constraints: unknown } | undefined) =>
  ((g?.constraints ?? []) as Array<{ type: string; days: number[]; from: string; to: string }>).filter((c) => c.type === "shift");

describe("onboarding finish pass: apply", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
    process.env.PLANNER_CLAUDE_BIN = "/nonexistent-claude";
  });

  it("AC-A1 each school class becomes an other goal 'Class: <name>' with a shift on its days and times", async () => {
    await answer("school", { enrolled: true, classes: [{ name: "Calculus", days: ["mon", "wed"], start: "10:00", end: "11:30" }] });
    await apply();
    const g = (await goals()).find((x) => x.title === "Class: Calculus");
    expect(g?.kind).toBe("other");
    expect(shiftOf(g)).toEqual([{ type: "shift", days: [0, 2], from: "10:00", to: "11:30" }]);
  });

  it("AC-A1 applying twice leaves one goal per class", async () => {
    await answer("school", { enrolled: true, classes: [{ name: "Calculus", days: ["mon"], start: "10:00", end: "11:00" }] });
    await apply();
    await apply();
    expect((await goals()).filter((x) => x.title === "Class: Calculus")).toHaveLength(1);
  });

  it("AC-A2 a hybrid job's commute widens the shift only on inPersonDays", async () => {
    await answer("jobs", [{ name: "Hyb", mode: "hybrid", days: ["mon", "tue"], inPersonDays: ["mon"], start: "09:00", end: "17:00", commuteMin: 30 }]);
    await apply();
    const s = shiftOf((await goals()).find((x) => x.title === "Hyb"));
    const on = (d: number) => s.find((c) => c.days.includes(d));
    expect(on(0)).toMatchObject({ from: "08:30", to: "17:30" });
    expect(on(1)).toMatchObject({ from: "09:00", to: "17:00" });
  });

  it("AC-A3 a remote async job gets no shift constraint", async () => {
    await answer("jobs", [{ name: "Async", mode: "remote", schedule: "async", days: ["mon", "tue"], start: "09:00", end: "17:00" }]);
    await apply();
    expect(shiftOf((await goals()).find((x) => x.title === "Async"))).toHaveLength(0);
  });

  it("AC-A4 a rigid remote job keeps its shift constraint", async () => {
    await answer("jobs", [{ name: "Rigid", mode: "remote", schedule: "rigid", days: ["mon"], start: "09:00", end: "17:00" }]);
    await apply();
    expect(shiftOf((await goals()).find((x) => x.title === "Rigid"))).toEqual([{ type: "shift", days: [0], from: "09:00", to: "17:00" }]);
  });
});

describe("onboarding finish pass: skip", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    for (const t of ["goals", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
    process.env.PLANNER_CLAUDE_BIN = "/nonexistent-claude";
  });

  const all: Question[] = [
    ...Object.values(QUESTIONS),
    ...["name", "mode", "schedule", "inPersonDays", "days", "start", "end", "commuteMin", "another"].map((f) => jobQuestion(0, f)),
    purposeQuestion(0, { id: "c1", name: "Cal" }),
  ].filter((q) => q.kind !== "review");

  it("AC-B1 every question except review is marked skippable", () => {
    expect(all.filter((q) => !q.skippable).map((q) => q.id)).toEqual([]);
  });

  it("AC-B1 the wizard shows a Skip control on every non-review question", () => {
    const missing: string[] = [];
    for (const q of all) {
      const { unmount } = render(wiz(q));
      if (!screen.queryByRole("button", { name: /^skip$/i })) missing.push(q.id);
      unmount();
    }
    expect(missing).toEqual([]);
  });

  it("AC-B1 skipping a question saves null and apply keeps defaults", async () => {
    const { skip } = await import("@/app/onboarding/actions");
    const { getUserProfile } = await import("@/lib/profile");
    expect((await skip("sleep.bed")).error).toBeUndefined();
    expect((await skip("hobbies")).error).toBeUndefined();
    const p = getUserProfile(getDb(), U);
    expect(p?.sleep?.bed ?? null).toBeNull();
    expect(p?.hobbies ?? null).toBeNull();
    const { DEFAULT_PROFILE, getProfile } = await import("@/lib/memory/profile");
    await apply();
    expect(getProfile(getDb(), U).sleep).toEqual(DEFAULT_PROFILE.sleep);
  });
});

describe("onboarding finish pass: summary", () => {
  const CAL = "6f1c2d3e-aaaa-4bbb-8ccc-1234567890ab";
  const text = () =>
    buildSummary(
      {
        has_job: true,
        calendars: [{ calendarId: CAL, purpose: "work" }],
        jobs: [{ name: "Cafe", mode: "hybrid", days: ["mon", "tue"], start: "09:00", end: "17:00", commuteMin: 20 }],
        hobbies: [{ name: "Guitar", perWeek: 3, minutes: 30 }],
        obligations: [{ name: "Freelance", perWeek: 2, minutes: 90 }],
        goals: [{ title: "LSAT", kind: "one_off", deadline: "2027-03-01", estimateHours: 40 }],
      },
      { calendarNames: { [CAL]: "Team Calendar" } },
    )
      .map((l) => `${l.label}: ${l.value}`)
      .join("\n");

  it("AC-C1 summary shows calendar names, not UUIDs", () => {
    const t = text();
    expect(t).toContain("Team Calendar");
    expect(t).not.toContain(CAL);
  });

  it("AC-C1 summary labels are human, with no raw keys", () => {
    expect(text()).not.toMatch(/has_job|Has_job|inPersonDays|perWeek/);
  });

  it("AC-C1 summary shows job, hobby, obligation and goal details", () => {
    const t = text();
    for (const s of ["mon", "09:00", "17:00", "hybrid", "2027-03-01", "40", "Guitar", "3", "30", "Freelance", "90"]) expect(t).toContain(s);
  });
});

describe("onboarding finish pass: accessibility", () => {
  it("AC-D1 text inputs use a focus ring that is not the faint 40% ring", () => {
    const q: Question = { id: "sleep.bed", kind: "time", prompt: "Bed?" };
    render(<QuestionInput question={q} value="" onChange={() => {}} />);
    const cls = screen.getByLabelText("Bed?").className;
    expect(cls).toMatch(/(^|\s)focus-visible:ring-(2|3|4)(\s|$)/);
    expect(cls).toMatch(/(^|\s)focus-visible:ring-ring(\s|$)/);
    expect(cls).not.toContain("ring-ring/40");
  });

  it("AC-D2 the question heading has a visible focus style", () => {
    render(wiz({ id: "sleep.bed", kind: "time", prompt: "Bed?" }));
    const cls = screen.getByRole("heading", { name: "Bed?" }).className;
    expect(cls).toMatch(/focus-visible:(ring|outline)/);
    expect(cls).not.toMatch(/(^|\s)outline-none(\s|$)/);
  });

  it("AC-D3 the calendars step error element has role alert", async () => {
    const { fireEvent, waitFor } = await import("@testing-library/react");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ error: "Bad feed" }) })));
    render(<CalendarsStep />);
    fireEvent.change(screen.getByLabelText("ICS feed URL"), { target: { value: "https://x.test/a.ics" } });
    fireEvent.submit(screen.getByLabelText("ICS feed URL").closest("form") as HTMLFormElement);
    await waitFor(() => expect(screen.getByText("Bad feed")).toBeTruthy());
    expect(screen.getByText("Bad feed").getAttribute("role")).toBe("alert");
    vi.unstubAllGlobals();
  });
});
