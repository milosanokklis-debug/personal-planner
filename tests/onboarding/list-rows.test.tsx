// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionInput } from "@/components/onboarding/question-input";
import { QUESTIONS } from "@/lib/onboarding/questions";

afterEach(cleanup);

function Harness({ id, initial, spy }: { id: string; initial: unknown; spy: (v: unknown) => void }) {
  const [v, setV] = useState<unknown>(initial);
  return <QuestionInput question={QUESTIONS[id]} value={v} onChange={(x) => { setV(x); spy(x); }} />;
}
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0];

describe("list row fields", () => {
  it("AC-I1 hobby row saves name, times per week and minutes", () => {
    const spy = vi.fn();
    render(<Harness id="hobbies" initial={[{ name: "" }]} spy={spy} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Run" } });
    fireEvent.change(screen.getByLabelText(/times per week/i), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText(/minutes/i), { target: { value: "45" } });
    expect(last(spy)).toEqual([{ name: "Run", perWeek: 3, minutes: 45 }]);
  });

  it("AC-I1 one-off goal row shows a deadline field and saves kind and deadline", () => {
    const spy = vi.fn();
    render(<Harness id="goals" initial={[{ title: "" }]} spy={spy} />);
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "Essay" } });
    fireEvent.click(screen.getByRole("radio", { name: /one off/i }));
    fireEvent.change(screen.getByLabelText(/deadline/i), { target: { value: "2026-12-01" } });
    expect(last(spy)).toMatchObject([{ title: "Essay", kind: "one_off", deadline: "2026-12-01" }]);
  });

  it("AC-I1 deadline field is absent for a long term goal", () => {
    render(<Harness id="goals" initial={[{ title: "Piano", kind: "long_term" }]} spy={() => {}} />);
    expect(screen.queryByLabelText(/deadline/i)).toBeNull();
    expect(screen.getByLabelText(/hours/i)).toBeTruthy();
  });
});
