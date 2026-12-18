// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(life)/life/actions", () => ({ addTaskAction: vi.fn(), completeTaskAction: vi.fn(), rescheduleTaskAction: vi.fn() }));
const fail = { on: false };
vi.mock("@/lib/life/tasks", async (orig) => {
  const real = await orig<typeof import("@/lib/life/tasks")>();
  return {
    ...real,
    listTasks: (...a: Parameters<typeof real.listTasks>) => {
      if (fail.on) throw new Error("db down");
      return real.listTasks(...a);
    },
  };
});

const today = new Date().toISOString().slice(0, 10);

beforeAll(() => {
  const db = getDb();
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g1','u1@x.test'),('u2','g2','u2@x.test')").run();
  db.prepare("INSERT INTO todos(id,user_id,title,due) VALUES('t1','u1','Essay',?),('t2','u2','Not mine',?)").run(today, today);
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",all_day) VALUES('e1','u1','google','x1','Holiday',?,?,1)`)
    .run(`${today}T00:00:00.000Z`, `${today}T23:59:00.000Z`);
});
afterEach(() => {
  cleanup();
  fail.on = false;
});

const sp = { searchParams: Promise.resolve({ tz: "UTC" }) };

describe("/life Today page", () => {
  it("shows today's agenda and the user's tasks, with links to Calendar and Tasks", async () => {
    const { default: Page } = await import("@/app/(life)/life/page");
    render(await Page(sp));
    expect(within(screen.getByRole("region", { name: "Agenda" })).getByText("Holiday")).toBeTruthy();
    const top = screen.getByRole("region", { name: "Top tasks" });
    expect(within(top).getByRole("checkbox", { name: "Essay" })).toBeTruthy();
    expect(within(top).queryByText("Not mine")).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Life" });
    expect(within(nav).getByRole("link", { name: "Tasks" }).getAttribute("href")).toBe("/life/tasks");
    expect(within(nav).getByRole("link", { name: "Calendar" }).getAttribute("href")).toBe("/life/calendar");
  });

  it("shows the error state when loading fails", async () => {
    fail.on = true;
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const { default: Page } = await import("@/app/(life)/life/page");
    render(await Page(sp));
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("loading and error boundaries", async () => {
    const { default: Loading } = await import("@/app/(life)/life/loading");
    render(<Loading />);
    expect(document.querySelector("[aria-busy='true']")).toBeTruthy();
    cleanup();
    const { default: ErrorBoundary } = await import("@/app/(life)/life/error");
    const retry = vi.fn();
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    render(<ErrorBoundary error={new Error("boom")} retry={retry} />);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe("/life/tasks page", () => {
  it("lists only the user's tasks with a link back to /life", async () => {
    const { default: Page } = await import("@/app/(life)/life/tasks/page");
    render(await Page(sp));
    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Open tasks" })).getByRole("checkbox", { name: "Essay" })).toBeTruthy();
    expect(screen.queryByText("Not mine")).toBeNull();
    expect(screen.getByRole("link", { name: "Life" }).getAttribute("href")).toBe("/life");
  });

  it("shows the error state when loading fails", async () => {
    fail.on = true;
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const { default: Page } = await import("@/app/(life)/life/tasks/page");
    render(await Page(sp));
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("loading and error boundaries", async () => {
    const { default: Loading } = await import("@/app/(life)/life/tasks/loading");
    render(<Loading />);
    expect(document.querySelector("[aria-busy='true']")).toBeTruthy();
    cleanup();
    const { default: ErrorBoundary } = await import("@/app/(life)/life/tasks/error");
    const retry = vi.fn();
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    render(<ErrorBoundary error={new Error("boom")} retry={retry} />);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
