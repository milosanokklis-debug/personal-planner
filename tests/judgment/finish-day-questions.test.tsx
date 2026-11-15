// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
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

describe("FIN-2 /questions list", () => {
  it("FIN-2g the /questions list (full QuestionStack) still renders every card with free text", async () => {
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    render(<QuestionStack questions={THREE} />);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByLabelText("Your answer")).toHaveLength(3);
    expect(screen.queryByText(/1 of 3/)).toBeNull();
  });
});
