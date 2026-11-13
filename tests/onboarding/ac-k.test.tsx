// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { QuestionInput } from "@/components/onboarding/question-input";
import { QUESTIONS } from "@/lib/onboarding/questions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), redirect: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1", email: "u1@x.test" }) }));

const U = "u1";
afterEach(cleanup);

function Harness({ initial, spy }: { initial: unknown; spy: (v: unknown) => void }) {
  const [v, setV] = useState<unknown>(initial);
  return <QuestionInput question={QUESTIONS.goals} value={v} onChange={(x) => { setV(x); spy(x); }} />;
}
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0] as Record<string, unknown>[];

describe("AC-K1 editing AI-estimated hours marks them as the user's", () => {
  it("AC-K1 editing hours on an ai row sets estimatedBy user", () => {
    const spy = vi.fn();
    render(<Harness initial={[{ title: "Piano", kind: "long_term", estimateHours: 5, estimatedBy: "ai" }]} spy={spy} />);
    fireEvent.change(screen.getByLabelText(/hours/i), { target: { value: "8" } });
    expect(last(spy)[0]).toMatchObject({ estimateHours: 8, estimatedBy: "user" });
  });

  it("AC-K1 emptying hours on an ai row clears estimatedBy", () => {
    const spy = vi.fn();
    render(<Harness initial={[{ title: "Piano", kind: "long_term", estimateHours: 5, estimatedBy: "ai" }]} spy={spy} />);
    fireEvent.change(screen.getByLabelText(/hours/i), { target: { value: "" } });
    const row = last(spy)[0];
    expect(row.estimateHours).toBeUndefined();
    expect(row.estimatedBy).toBeUndefined();
  });
});

describe("AC-K2 skip on a stale id", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    for (const t of ["goals", "calendars", "linked_accounts", "onboarding_profile", "user_profile", "users"]) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  });

  it("AC-K2 skip(jobs.99999.name) returns an error instead of throwing", async () => {
    const { saveAnswer } = await import("@/lib/profile");
    saveAnswer(getDb(), U, "has_job", true, "next");
    saveAnswer(getDb(), U, "jobs", [{ name: "Cafe", mode: "in_person" }], "next");
    const { skip } = await import("@/app/onboarding/actions");
    const r = await skip("jobs.99999.name");
    expect(r.error).toBeTruthy();
  });
});
