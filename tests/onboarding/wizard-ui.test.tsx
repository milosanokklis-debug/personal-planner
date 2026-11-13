// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { Wizard } from "@/components/onboarding/wizard";
import type { Question } from "@/lib/onboarding/questions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

afterEach(cleanup);

const mkActions = () => ({
  answer: vi.fn(async () => {}),
  back: vi.fn(async () => {}),
  skip: vi.fn(async () => {}),
  skipAll: vi.fn(async () => {}),
  finish: vi.fn(async () => {}),
});
const timeQ: Question = { id: "sleep.wake", kind: "time", prompt: "When do you wake up?", skippable: true };
const minQ: Question = { id: "shower.minutes", kind: "minutes", prompt: "How many minutes does a shower take?" };
const nextQ: Question = { id: "sleep.bed", kind: "time", prompt: "When do you go to bed?" };

function ui(question: Question | null, actions = mkActions()) {
  return <Wizard question={question} prefill={null} progress={0.3} canBack actions={actions} />;
}

describe("onboarding wizard UI", () => {
  it("AC-4.1 shows one question prompt, Back, Skip and a progressbar", () => {
    render(ui(timeQ));
    expect(screen.getAllByRole("heading").filter((h) => h.textContent === timeQ.prompt)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /back/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /skip/i })).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).not.toBeNull();
  });

  it("AC-4.1 hides Skip when the question is not skippable", () => {
    render(ui(minQ));
    expect(screen.queryByRole("button", { name: /^skip$/i })).toBeNull();
  });

  it("AC-4.2 typing a number and clicking Continue answers with a number", () => {
    const actions = mkActions();
    render(ui(minQ, actions));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(actions.answer).toHaveBeenCalledWith("shower.minutes", 12);
  });

  it("AC-4.2 rerendering with the next question replaces the old prompt", () => {
    const { rerender } = render(ui(minQ));
    expect(screen.getByText(minQ.prompt)).toBeTruthy();
    rerender(ui(nextQ));
    expect(screen.queryByText(minQ.prompt)).toBeNull();
    expect(screen.getByText(nextQ.prompt)).toBeTruthy();
  });

  it("AC-4.3 allowDontCare question shows Don't care and answers dont_care", () => {
    const actions = mkActions();
    render(ui({ ...nextQ, allowDontCare: true }, actions));
    fireEvent.click(screen.getByRole("button", { name: /don't care/i }));
    expect(actions.answer).toHaveBeenCalledWith("sleep.bed", "dont_care");
  });

  it("AC-4.3 question without allowDontCare shows no Don't care button", () => {
    render(ui(nextQ));
    expect(screen.queryByRole("button", { name: /don't care/i })).toBeNull();
  });
});

describe("onboarding answer server action", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    db.prepare("DELETE FROM users").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-u1", "u1@x.test");
  });

  it("AC-4.2 answer persists the value and advances current_step", async () => {
    const { answer } = await import("@/app/onboarding/actions");
    const { getUserProfile, getOnboardingState } = await import("@/lib/profile");
    const res = await answer("goals", [{ title: "Piano", kind: "long_term" }]);
    expect(res?.error).toBeUndefined();
    const db = getDb();
    expect(getUserProfile(db, "u1")?.goals?.[0]).toMatchObject({ title: "Piano" });
    const step = getOnboardingState(db, "u1").currentStep;
    expect(step).not.toBeNull();
    expect(step).not.toBe("goals");
  });
});
