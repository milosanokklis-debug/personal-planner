// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodoView } from "@/components/todo/todo-view";
import { buildGroups } from "@/components/todo/helpers";
import type { TodoRow } from "@/lib/todos";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const todo = (o: Partial<TodoRow> & Record<string, unknown> = {}): TodoRow =>
  ({
    id: "t", user_id: "u", session_id: null, goal_id: null, title: "T", done_at: null, due: null,
    carried_from: null, explainer: null, link_url: null, priority: null, source: "user", due_at: null, ...o,
  }) as TodoRow;

const email = todo({
  id: "m1", title: "Reply to advisor", source: "email", link_url: "https://mail.google.com/mail/u/0/#inbox/abc",
  due_at: "2026-11-12T22:00:00.000Z", priority: 2, explainer: "Advisor wants a reply",
});
const group = (title: string) => ({ key: "unscheduled", title, session: null, todos: [email, todo({ id: "p", title: "Plain" })] });
const render7 = (groups: any[]) =>
  render(<TodoView initialGroups={buildGroups({ today: "2026-11-12", groups } as any)} streak={{ current: 0, best: 0, freezeUsed: false }} goalStreaks={[]} />);

describe("AC-7b.3 todo list", () => {
  it("AC-7b.3 email to-do shows an Open in Gmail link and its due date without expanding", () => {
    render7([group("Anytime today")]);
    const row = screen.getAllByTestId("todo-item").find((li) => li.textContent?.includes("Reply to advisor"))!;
    const link = within(row).getByRole("link", { name: /Gmail/i });
    expect(link.getAttribute("href")).toBe("https://mail.google.com/mail/u/0/#inbox/abc");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(row.textContent).toMatch(/Nov 12|12 Nov|11\/12|2026-11-12/);
    expect(within(row).queryByText("Advisor wants a reply")).toBeNull();
  });
  it("AC-7b.3 non-email to-dos get no Gmail link", () => {
    render7([group("Anytime today")]);
    const row = screen.getAllByTestId("todo-item").find((li) => li.textContent?.includes("Plain"))!;
    expect(within(row).queryByRole("link", { name: /Gmail/i })).toBeNull();
  });
  it("AC-7b.3 priority>=2 to-dos still expand to the explainer card", () => {
    render7([group("Anytime today")]);
    fireEvent.click(screen.getByRole("button", { name: "Reply to advisor details" }));
    expect(screen.getByText("Advisor wants a reply")).toBeTruthy();
  });
  it("AC-7b.3 heading reads Anytime today and session groups keep their order", () => {
    render7([
      { key: "s1", title: "Study", session: { id: "s1", title: "Study", start: "2026-11-12T14:00:00Z", end: "2026-11-12T15:00:00Z" }, todos: [] },
      group("Anytime today"),
    ]);
    const heads = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(heads).toEqual(["Study", "Anytime today"]);
    expect(screen.queryByText("Unscheduled")).toBeNull();
  });
  it("AC-7b.3 a to-do added loose lands under a group titled Anytime today", async () => {
    const added = todo({ id: "n", title: "Fresh" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(added), { status: 201 })));
    render7([{ key: "s1", title: "Study", session: { id: "s1", title: "Study", start: "2026-11-12T14:00:00Z", end: "2026-11-12T15:00:00Z" }, todos: [] }]);
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Fresh" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add a to-do" }));
    expect(await screen.findByRole("region", { name: "Anytime today" })).toBeTruthy();
  });
});
