// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MonthGrid } from "@/components/calendar/month-grid";
import { YearGrid } from "@/components/calendar/year-grid";
import { WeekGrid } from "@/components/calendar/week-grid";
import { MiniMonth } from "@/components/calendar/mini-month";
import type { CalItem } from "@/components/calendar/layout";
import { TodoItem } from "@/components/todo/todo-item";
import { PrioritiesManager } from "@/app/(app)/priorities/priorities-manager";
import { migrate, openDb } from "@/lib/db";
import { createMemory, acceptProposal, proposeMemories } from "@/lib/memory";
import type { TodoRow } from "@/lib/todos";

/* eslint-disable @typescript-eslint/no-explicit-any */
const U = "u-1";
const state: { db: ReturnType<typeof openDb> | null } = { db: null };
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u-1" }) }));
vi.mock("@/lib/db", async (orig) => ({ ...((await orig()) as object), getDb: () => state.db }));

afterEach(cleanup);

const todo = (over: Partial<TodoRow>): TodoRow => ({
  id: "t1", user_id: U, session_id: null, goal_id: null, title: "Reply to Sam", done_at: null, due: null,
  carried_from: null, explainer: "ctx", link_url: null, priority: null, source: "email", due_at: null, ...over,
});

describe("step8 (1) Gmail link allow-list", () => {
  const open = (t: TodoRow) => {
    render(<TodoItem todo={t} onToggle={() => {}} />);
    const btn = screen.queryByRole("button", { name: /reply to sam/i });
    if (btn && btn.getAttribute("aria-expanded") === "false") btn.click();
  };
  it("renders the Gmail link for https://mail.google.com/", async () => {
    open(todo({ link_url: "https://mail.google.com/mail/u/0/#inbox/abc" }));
    expect(await screen.findByRole("link", { name: /open in gmail/i })).toBeTruthy();
  });
  it.each([
    "javascript:alert(1)",
    "http://mail.google.com/mail/u/0/",
    "https://evil.example.com/mail.google.com/",
    "https://mail.google.com.evil.example/",
  ])("renders no Gmail link for %s", async (url) => {
    open(todo({ link_url: url }));
    await Promise.resolve();
    expect(screen.queryByRole("link", { name: /open in gmail/i })).toBeNull();
  });
});

describe("step8 (2) learned preferences come from active preference memories", () => {
  beforeEach(() => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub", "u@x.test");
    createMemory(db, U, { kind: "preference", content: "Likes deep work before noon" });
    createMemory(db, U, { kind: "boundary", content: "No Friday meetings" });
    proposeMemories(db, U, [{ kind: "preference", content: "Proposed only pref" }]);
    state.db = db;
  });
  it("lists active preference memories under Learned preferences, not boundaries or proposals", async () => {
    const { default: Page } = await import("@/app/(app)/memory/page");
    render(await Page());
    const h = screen.getByRole("heading", { name: /learned preferences/i });
    const section = (h.closest("section") ?? h.parentElement) as HTMLElement;
    expect(within(section).getByText("Likes deep work before noon")).toBeTruthy();
    expect(within(section).queryByText("No Friday meetings")).toBeNull();
    expect(within(section).queryByText("Proposed only pref")).toBeNull();
  });
});
void acceptProposal;

describe("step8 (3) add-priority disabled button explains why", () => {
  it("is disabled with a hint linked by aria-describedby when name is empty", () => {
    render(<PrioritiesManager initialPriorities={[]} />);
    const btn = screen.getByRole("button", { name: "Add priority" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    const id = btn.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id as string)?.textContent ?? "").toMatch(/name/i);
  });
});

describe("step8 (4) calendar drill-down keeps ?layer=all", () => {
  const items: CalItem[] = [
    { id: "e1", kind: "event", title: "Ev", start: "2026-11-12T15:00:00.000Z", end: "2026-11-12T16:00:00.000Z", allDay: false } as CalItem,
  ];
  const calHrefs = () =>
    screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "").filter((h) => h.startsWith("/calendar"));
  const P = { items, date: "2026-11-12", today: "2026-11-12", layer: "all" } as any;
  it("month grid day links", () => {
    render(<MonthGrid {...P} />);
    const h = calHrefs();
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((x) => x.includes("layer=all"))).toBe(true);
  });
  it("year grid month and day links", () => {
    render(<YearGrid {...P} />);
    const h = calHrefs();
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((x) => x.includes("layer=all"))).toBe(true);
  });
  it("week grid day-header links", () => {
    render(<WeekGrid {...P} />);
    const h = calHrefs();
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((x) => x.includes("layer=all"))).toBe(true);
  });
  it("mini month day links", () => {
    render(<MiniMonth date="2026-11-12" today="2026-11-12" layer="all" {...({} as any)} />);
    const h = calHrefs();
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((x) => x.includes("layer=all"))).toBe(true);
  });
});
