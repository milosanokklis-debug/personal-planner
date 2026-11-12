// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("next/navigation", () => ({
  usePathname: () => "/calendar",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("view=day&date=2026-02-04"),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const load = async (rel: string) => (await import(/* @vite-ignore */ resolve(process.cwd(), rel))) as any;

const Q = (id: string, prompt: string) => ({ id, kind: "event", prompt, ref_type: "event", ref_id: `ev-${id}` });
const THREE = [Q("a", "Is A required?"), Q("b", "Is B required?"), Q("c", "Is C required?")];

async function renderDay(questions: ReturnType<typeof Q>[]) {
  const { DayView } = await load("src/components/calendar/day-view.tsx");
  return render(<DayView date="2026-02-04" today="2026-02-04" items={[]} sessions={[]} questions={questions} />);
}

describe("FIN-2 Day-view compact question stack", () => {
  it("FIN-2a shows one card with a '1 of N' counter", async () => {
    await renderDay(THREE);
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Is A required?")).toBeTruthy();
    expect(screen.queryByText("Is B required?")).toBeNull();
  });

  it("FIN-2b Next and Previous move between cards and update the counter", async () => {
    await renderDay(THREE);
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(screen.getByText("2 of 3")).toBeTruthy();
    expect(screen.getByText("Is B required?")).toBeTruthy();
    expect(screen.queryByText("Is A required?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(screen.getByText("Is A required?")).toBeTruthy();
  });

  it("FIN-2c has a See all link to /questions", async () => {
    await renderDay(THREE);
    expect(screen.getByRole("link", { name: /see all/i }).getAttribute("href")).toBe("/questions");
  });

  it("FIN-2d hides the free-text field behind an 'Answer in your words' disclosure", async () => {
    await renderDay(THREE);
    expect(screen.queryByLabelText("Your answer")).toBeNull();
    const toggle = screen.getByText(/answer in your words/i);
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Your answer")).toBeTruthy();
  });

  it("FIN-2e keeps the answer buttons on the card", async () => {
    await renderDay(THREE);
    for (const n of ["Required", "Optional", "Skip", "Skip all like this"]) {
      expect(screen.getByRole("button", { name: n })).toBeTruthy();
    }
  });

  it("FIN-2f a single question shows '1 of 1'", async () => {
    await renderDay([Q("a", "Is A required?")]);
    expect(screen.getByText("1 of 1")).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("FIN-2g the /questions list (full QuestionStack) still renders every card with free text", async () => {
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    render(<QuestionStack questions={THREE} />);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByLabelText("Your answer")).toHaveLength(3);
    expect(screen.queryByText(/1 of 3/)).toBeNull();
  });
});
