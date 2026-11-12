// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { migrate, openDb } from "@/lib/db";

/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(() => cleanup());

const load = async (rel: string) => (await import(/* @vite-ignore */ resolve(process.cwd(), rel))) as any;
const U = "u-1";
const D = "2026-11-12";
const NOW = "2026-01-01T00:00:00.000Z";
const END_OF_DAY = "2026-11-13T04:59:59.999Z"; // 23:59:59.999 ET (EST)
const z = (h: number, m = 0, day = 12) => new Date(Date.UTC(2026, 10, day, h + 5, m)).toISOString();

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g", "a@b.c", "A", "p", NOW, NOW);
  const ses = (id: string, start: string, end: string) =>
    db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status) VALUES(?,?,?,?,?,?)')
      .run(id, U, `T-${id}`, start, end, "planned");
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run("u-2", "g2", "x@y.z", "B", "p", NOW, NOW);
  const td = (id: string, o: Record<string, unknown> = {}) => {
    const r = { session_id: null, created_at: z(8), due_at: null, due: null, done_at: null, source: "user", link_url: null, ...o };
    db.prepare("INSERT INTO todos(id,user_id,session_id,title,created_at,updated_at,due_at,due,done_at,source,link_url) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, (o.user_id as string) ?? U, r.session_id, `todo-${id}`, r.created_at, r.created_at, r.due_at, r.due, r.done_at, r.source, r.link_url);
  };
  return { db, ses, td };
}

describe("AC-7b.3 getSessionsWithTodos Anytime today pseudo-session", () => {
  it("AC-7b.3 appends the pseudo-session last with unfinished unscheduled to-dos of that ET day", async () => {
    const { db, ses, td } = setup();
    ses("s1", z(9), z(10));
    td("loose-created");
    td("loose-due", { due: D, created_at: z(8, 0, 1) });
    td("loose-due-at", { due_at: z(15), created_at: z(8, 0, 1) });
    td("done", { done_at: z(9) });
    td("other-day", { created_at: z(8, 0, 13) });
    td("other-user", { user_id: "u-2" });
    td("due-elsewhere", { due: "2026-11-20" });
    td("due-at-elsewhere", { due_at: z(15, 0, 20) });
    td("in-session", { session_id: "s1" });
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    const out = getSessionsWithTodos(db, U, D);
    expect(out.map((s: any) => s.id)).toEqual(["s1", "anytime"]);
    const any = out[1];
    expect(any).toMatchObject({ title: "Anytime today", start: END_OF_DAY, end: END_OF_DAY, status: "planned" });
    expect(any.todos.map((t: any) => t.id).sort()).toEqual(["loose-created", "loose-due", "loose-due-at"]);
    expect(out[0].todos.map((t: any) => t.id)).toEqual(["in-session"]);
  });
  it("AC-7b.3 is omitted when there are no unscheduled to-dos", async () => {
    const { db, ses, td } = setup();
    ses("s1", z(9), z(10));
    td("done", { done_at: z(9) });
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    expect(getSessionsWithTodos(db, U, D).map((s: any) => s.id)).toEqual(["s1"]);
  });
  it("AC-7b.3 with no sessions and no anytime to-dos still returns []", async () => {
    const { db } = setup();
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    expect(getSessionsWithTodos(db, U, D)).toEqual([]);
  });
  it("AC-7b.3 with no sessions but an anytime to-do returns just the pseudo-session", async () => {
    const { db, td } = setup();
    td("a");
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    expect(getSessionsWithTodos(db, U, D).map((s: any) => s.id)).toEqual(["anytime"]);
  });
});

describe("AC-7b.3 DaySessionsPanel renders the Anytime today pseudo-session", () => {
  it("AC-7b.3 shows the heading and an email to-do with its Gmail link", async () => {
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    const t = {
      id: "m1", user_id: U, session_id: null, goal_id: null, title: "Reply to advisor", done_at: null, due: "2026-11-12",
      carried_from: null, explainer: "Advisor wants a reply", link_url: "https://mail.google.com/mail/u/0/#inbox/abc", priority: 2,
      source: "email", due_at: z(17),
    };
    render(<DaySessionsPanel sessions={[{ id: "anytime", title: "Anytime today", start: END_OF_DAY, end: END_OF_DAY, status: "planned", todos: [t] }] as any} />);
    const panel = screen.getByRole("region", { name: "Sessions and to-dos" });
    expect(within(panel).getByText("Anytime today")).toBeTruthy();
    expect(within(panel).getByRole("checkbox", { name: /Reply to advisor/ })).toBeTruthy();
    const link = within(panel).getByRole("link", { name: /Gmail/i });
    expect(link.getAttribute("href")).toBe(t.link_url);
    expect(link.getAttribute("rel")).toContain("noopener");
    const row = link.closest("li") ?? panel;
    expect(row.textContent).toMatch(/Nov 12|12 Nov|11\/12|2026-11-12/);
    fireEvent.click(within(panel).getByRole("button", { name: /Reply to advisor.*details/i }));
    expect(within(panel).getByText("Advisor wants a reply")).toBeTruthy();
  });
});
