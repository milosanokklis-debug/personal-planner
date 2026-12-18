// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const fail = { on: false };
vi.mock("@/lib/life/calendar", async (orig) => {
  const real = await orig<typeof import("@/lib/life/calendar")>();
  return {
    ...real,
    getCalendarRange: (...a: Parameters<typeof real.getCalendarRange>) => {
      if (fail.on) throw new Error("db down");
      return real.getCalendarRange(...a);
    },
  };
});

beforeAll(() => {
  const db = getDb();
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g1','u1@x.test'),('u2','g2','u2@x.test')").run();
  const ev = db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end") VALUES(?,?,'google',?,?,?,?)`);
  ev.run("e1", "u1", "x1", "Dentist", "2026-02-04T15:00:00.000Z", "2026-02-04T16:00:00.000Z");
  ev.run("e2", "u1", "x2", "Next week", "2026-02-10T15:00:00.000Z", "2026-02-10T16:00:00.000Z");
  ev.run("e3", "u2", "x3", "Not mine", "2026-02-04T15:00:00.000Z", "2026-02-04T16:00:00.000Z");
  db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end") VALUES('s1','u1','Essay','2026-02-05T13:00:00.000Z','2026-02-05T14:00:00.000Z')`).run();
});
afterEach(() => {
  cleanup();
  fail.on = false;
});

async function renderPage(sp: Record<string, string>) {
  const { default: Page } = await import("@/app/(life)/life/calendar/page");
  render(await Page({ searchParams: Promise.resolve(sp) }));
}

describe("/life/calendar page", () => {
  it("shows the week's items for view=week and date", async () => {
    await renderPage({ view: "week", date: "2026-02-04", tz: "UTC" });
    expect(screen.getByRole("heading", { level: 1, name: "Calendar" })).toBeTruthy();
    const cal = screen.getByRole("region", { name: "Calendar" });
    expect(cal.getAttribute("data-view")).toBe("week");
    expect(within(cal).getByText("Dentist")).toBeTruthy();
    expect(within(cal).getByText("Essay")).toBeTruthy();
    expect(within(cal).queryByText("Next week")).toBeNull();
    expect(within(cal).queryByText("Not mine")).toBeNull();
  });

  it("falls back to week and today for bad params, and shows empty when nothing is in range", async () => {
    await renderPage({ view: "year", date: "2026-02-30", tz: "UTC" });
    expect(screen.getByRole("region", { name: "Calendar" }).getAttribute("data-view")).toBe("week");
    expect(screen.getByText("Nothing scheduled this week.")).toBeTruthy();
  });

  it("falls back to today for an out-of-range date instead of throwing", async () => {
    await renderPage({ view: "month", date: "2026-13-01", tz: "UTC" });
    expect(screen.getByRole("region", { name: "Calendar" }).getAttribute("data-view")).toBe("month");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("error boundary logs the error", async () => {
    const { default: ErrorBoundary } = await import("@/app/(life)/life/calendar/error");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("boom");
    render(<ErrorBoundary error={err} retry={() => {}} />);
    expect(log).toHaveBeenCalledWith(expect.any(String), err);
    log.mockRestore();
  });

  it("shows the error state when the data function throws", async () => {
    fail.on = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderPage({ view: "day", date: "2026-02-04" });
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("the life home links to the calendar", async () => {
    const { default: Life } = await import("@/app/(life)/life/page");
    render(await Life({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("link", { name: "Calendar" }).getAttribute("href")).toBe("/life/calendar");
  });
});

describe("/life/calendar boundaries", () => {
  it("loading shows a busy skeleton", async () => {
    const { default: Loading } = await import("@/app/(life)/life/calendar/loading");
    render(<Loading />);
    expect(document.querySelector("[aria-busy='true']")).toBeTruthy();
  });

  it("error shows an alert whose button retries", async () => {
    const { default: ErrorBoundary } = await import("@/app/(life)/life/calendar/error");
    const retry = vi.fn();
    render(<ErrorBoundary error={new Error("boom")} retry={retry} />);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
