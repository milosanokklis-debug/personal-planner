// @vitest-environment jsdom
// RED tests: the "Plan review" feature is being deleted (AC-1.1, AC-1.2).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssistantChat } from "@/components/assistant/assistant-chat";

const Chat = AssistantChat as unknown as React.ComponentType<Record<string, unknown>>;
const future = (hrs: number) => new Date(Date.now() + hrs * 3_600_000).toISOString();
const PLAN = [{ id: "s1", title: "Deep work", start: future(24), end: future(26), status: "planned" }];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-1.1 no plan review in the assistant chat", () => {
  it("AC-1.1 renders no Plan review heading and no Accept/Skip/Move buttons", () => {
    vi.stubGlobal("fetch", vi.fn());
    const extra = { plan: PLAN } as object;
    render(<Chat history={[]} questions={[]} {...extra} />);
    expect(screen.queryByRole("heading", { name: /plan review/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Skip Deep work/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull();
  });

  it("AC-1.1 chat still renders its message input and Send button", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<Chat history={[]} questions={[]} />);
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });
});

describe("AC-1.2 no PlanReview references in src", () => {
  it("AC-1.2 no src file mentions PlanReview or plan-review", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else {
          const text = readFileSync(p, "utf8");
          if (text.includes("PlanReview") || text.includes("plan-review")) hits.push(p);
        }
      }
    };
    walk(join(process.cwd(), "src"));
    expect(hits).toEqual([]);
  });
});
