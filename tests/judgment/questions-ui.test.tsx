// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate, openDb } from "@/lib/db";
import { createQuestion } from "@/lib/triage/questions";
import { addUser, seedWeek } from "../fixtures/judgment/week";

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({ pathname: "/todo", search: "view=week&date=2026-02-04", push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: h.refresh }),
  useSearchParams: () => new URLSearchParams(h.search),
  redirect: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));
vi.mock("@/components/shell/run-now-button", () => ({ RunNowButton: () => null, default: () => null }));

const fetchMock = vi.fn();
beforeEach(() => {
  h.push.mockReset();
  h.refresh.mockReset();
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
const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return { url, init, body: JSON.parse(init.body) };
};
function seedU1() {
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM users").run();
  addUser(db, "u1");
  db.prepare("UPDATE users SET email='u1@x.test' WHERE id='u1'").run();
  return db;
}

describe("AC-7a.1 nav", () => {
  it("AC-7a.1 NAV_ITEMS has Questions and Priorities", async () => {
    const { NAV_ITEMS } = await load("src/components/shell/nav-items.ts");
    const items = NAV_ITEMS as { label: string; href: string }[];
    expect(items.find((i) => i.label === "Assistant")?.href).toBe("/questions");
    expect(items.find((i) => i.label === "Priorities")?.href).toBe("/priorities");
  });
  it("AC-7a.1 SidebarNav links Questions and Priorities and shows the badge count", async () => {
    const { SidebarNav } = await load("src/components/shell/sidebar-nav.tsx");
    h.pathname = "/questions";
    render(<SidebarNav openQuestions={3} />);
    const q = screen.getByRole("link", { name: /Assistant/ });
    expect(q.getAttribute("href")).toBe("/questions");
    expect(q.getAttribute("aria-current")).toBe("page");
    expect(within(q).getByTestId("questions-badge").textContent).toBe("3");
    expect(screen.getByRole("link", { name: "Priorities" }).getAttribute("href")).toBe("/priorities");
  });
  it("AC-7a.1 badge is absent at 0 and when undefined", async () => {
    const { SidebarNav } = await load("src/components/shell/sidebar-nav.tsx");
    const { rerender } = render(<SidebarNav openQuestions={0} />);
    expect(screen.queryByTestId("questions-badge")).toBeNull();
    rerender(<SidebarNav />);
    expect(screen.queryByTestId("questions-badge")).toBeNull();
  });
  it("AC-7a.1 MobileNav accepts openQuestions and still renders", async () => {
    const { MobileNav } = await load("src/components/shell/mobile-nav.tsx");
    const { container } = render(<MobileNav user={{ email: "a@b.c", name: "A", picture: null }} openQuestions={2} />);
    expect(container.querySelector("button")).toBeTruthy();
  });
  it("AC-7a.1 app layout passes the open-question count to the nav", async () => {
    const db = seedU1();
    createQuestion(db, "u1", { kind: "event", refType: "event", refId: "e1", prompt: "A?" });
    createQuestion(db, "u1", { kind: "event", refType: "event", refId: "e2", prompt: "B?" });
    const { default: Layout } = await load("src/app/(app)/layout.tsx");
    render(await Layout({ children: <p>x</p> }));
    expect(screen.getAllByTestId("questions-badge")[0].textContent).toBe("2");
  });
});

describe("AC-7a.2 question stack", () => {
  it("AC-7a.2 renders a card per question and the empty state", async () => {
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    const { unmount } = render(<QuestionStack questions={[Q("a", "Is Lab required?"), Q("b", "Is Club optional?")]} />);
    expect(screen.getByRole("article", { name: "Is Lab required?" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Is Club optional?" })).toBeTruthy();
    unmount();
    render(<QuestionStack questions={[]} />);
    expect(screen.getByText(/No open questions/)).toBeTruthy();
  });
  it.each([
    ["Required", "required"], ["Optional", "optional"], ["Skip", "skip"], ["Skip all like this", "skip_all"],
  ])("AC-7a.2 %s button posts answer=%s and removes the card", async (label, answer) => {
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    render(<QuestionStack questions={[Q("a", "Is Lab required?")]} />);
    fireEvent.click(within(screen.getByRole("article", { name: "Is Lab required?" })).getByRole("button", { name: label }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Is Lab required?" })).toBeNull());
    const c = lastCall();
    expect(c.url).toBe("/api/questions/a");
    expect(c.init.method).toBe("POST");
    expect(c.body).toEqual({ answer });
  });
  it("AC-7a.2 free text posts answer=optional with text (route needs a valid answer key)", async () => {
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    render(<QuestionStack questions={[Q("a", "Is Lab required?")]} />);
    const card = screen.getByRole("article", { name: "Is Lab required?" });
    fireEvent.change(within(card).getByRole("textbox", { name: "Your answer" }), { target: { value: "only on Fridays" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Is Lab required?" })).toBeNull());
    expect(lastCall().body).toEqual({ answer: "optional", text: "only on Fridays" });
  });
  it("AC-7a.2 a failed answer keeps the card and shows the error", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "already answered" }) });
    const { QuestionStack } = await load("src/components/questions/question-stack.tsx");
    render(<QuestionStack questions={[Q("a", "Is Lab required?")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Required" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("already answered");
    expect(screen.getByRole("article", { name: "Is Lab required?" })).toBeTruthy();
  });
  it("AC-7a.2 questions page lists the user's open questions", async () => {
    const db = seedU1();
    createQuestion(db, "u1", { kind: "event", refType: "event", refId: "e1", prompt: "Open one?" });
    const { default: Page } = await load("src/app/(app)/questions/page.tsx");
    render(await Page());
    expect(screen.getByText("Open one?")).toBeTruthy();
  });
  it("AC-7a.2 day view shows the stack only when there are questions", async () => {
    const { DayView } = await load("src/components/calendar/day-view.tsx");
    const base = { date: "2026-02-04", today: "2026-02-04", items: [], sessions: [] };
    const { unmount } = render(<DayView {...base} questions={[Q("a", "Day question?")]} />);
    expect(screen.getByRole("article", { name: "Day question?" })).toBeTruthy();
    unmount();
    render(<DayView {...base} questions={[]} />);
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByText(/No open questions/)).toBeNull();
  });
});

describe("AC-7a.3 plan layer", () => {
  function seed() {
    const db = openDb(":memory:");
    migrate(db);
    addUser(db, "u-a");
    seedWeek(db, "u-a");
    const tri = (ev: string, cls: string, kept = 0, reason: string | null = "because") =>
      db.prepare("INSERT INTO event_triage(user_id,event_id,class,reason,content_hash,kept) VALUES('u-a',?,?,?,?,?)").run(ev, cls, reason, "h", kept);
    tri("ev-class", "essential");
    tri("ev-club", "optional", 0);
    tri("ev-webinar", "optional", 1);
    tri("ev-newsletter", "noise");
    // ev-office is left untriaged
    db.prepare(
      "INSERT INTO planned_sessions(id,user_id,title,\"start\",\"end\",status) VALUES('s1','u-a','Study','2026-02-04T10:00:00Z','2026-02-04T11:00:00Z','planned')",
    ).run();
    return db;
  }
  const FROM = "2026-02-01T00:00:00Z";
  const TO = "2026-02-09T00:00:00Z";
  const ids = (items: any[]) => items.map((i) => i.id);

  it("AC-7a.3 plan layer is the default: drops noise and unkept optional, keeps sessions", async () => {
    const { loadCalendarItems } = await load("src/components/calendar/data.ts");
    const db = seed();
    const items = loadCalendarItems(db, "u-a", FROM, TO);
    expect(ids(items)).toEqual(expect.arrayContaining(["ev-class", "ev-webinar", "ev-office", "s1"]));
    expect(ids(items)).not.toContain("ev-club");
    expect(ids(items)).not.toContain("ev-newsletter");
    expect(ids(loadCalendarItems(db, "u-a", FROM, TO, "plan"))).toEqual(ids(items));
  });
  it("AC-7a.3 layer all returns everything with triage fields; untriaged is ask", async () => {
    const { loadCalendarItems } = await load("src/components/calendar/data.ts");
    const items = loadCalendarItems(seed(), "u-a", FROM, TO, "all");
    const by = Object.fromEntries(items.map((i: any) => [i.id, i]));
    expect(by["ev-club"].triageClass).toBe("optional");
    expect(by["ev-club"].kept).toBe(false);
    expect(by["ev-webinar"].kept).toBe(true);
    expect(by["ev-newsletter"].triageClass).toBe("noise");
    expect(by["ev-class"].triageReason).toBe("because");
    expect(by["ev-office"].triageClass).toBe("ask");
    expect(by["s1"]).toBeTruthy();
  });
  it("AC-7a.3 chips carry data-triage-class, tentative and muted markers", async () => {
    const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
    const base = { kind: "event", allDay: false, calendars: [] };
    const at = (h: number) => ({ start: `2026-02-04T${String(h).padStart(2, "0")}:00:00Z`, end: `2026-02-04T${String(h + 1).padStart(2, "0")}:00:00Z` });
    const items = [
      { ...base, ...at(15), id: "e1", title: "Ess", triageClass: "essential" },
      { ...base, ...at(16), id: "e2", title: "Ask", triageClass: "ask" },
      { ...base, ...at(17), id: "e3", title: "Noi", triageClass: "noise" },
      { ...base, ...at(18), id: "e4", title: "OptNo", triageClass: "optional", kept: false },
      { ...base, ...at(19), id: "e5", title: "OptYes", triageClass: "optional", kept: true },
    ];
    render(<CalendarView view="day" date="2026-02-04" today="2026-02-04" items={items} sessions={[]} layer="all" />);
    const chip = (t: string) => screen.getAllByRole("button").find((b) => b.getAttribute("aria-label")?.startsWith(`${t},`))!;
    expect(chip("Ess").getAttribute("data-triage-class")).toBe("essential");
    expect(chip("Ess").getAttribute("data-muted")).toBeNull();
    expect(chip("Ask").getAttribute("data-tentative")).toBe("true");
    expect(chip("Ask").getAttribute("data-muted")).toBeNull();
    expect(chip("Noi").getAttribute("data-muted")).toBe("true");
    expect(chip("OptNo").getAttribute("data-muted")).toBe("true");
    expect(chip("OptYes").getAttribute("data-muted")).toBeNull();
  });
  const toggle = (name: string) => (screen.queryByRole("button", { name }) ?? screen.getByRole("link", { name })) as HTMLElement;
  it("AC-7a.3 toggle marks the active layer and All events targets ?layer=all keeping params", async () => {
    const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
    h.pathname = "/calendar";
    render(<CalendarView view="week" date="2026-02-04" today="2026-02-04" items={[]} sessions={[]} layer="plan" />);
    const plan = toggle("My plan");
    expect(plan.getAttribute("aria-current") ?? plan.getAttribute("aria-pressed")).toBeTruthy();
    expect(toggle("All events").getAttribute("aria-pressed")).not.toBe("true");
    fireEvent.click(toggle("All events"));
    const target = h.push.mock.calls.length ? String(h.push.mock.calls[0][0]) : toggle("All events").getAttribute("href")!;
    expect(target).toContain("layer=all");
    expect(target).toContain("view=week");
    expect(target).toContain("date=2026-02-04");
  });
  it("AC-7a.3 My plan removes the layer param when layer is all", async () => {
    const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
    h.pathname = "/calendar";
    h.search = "view=week&date=2026-02-04&layer=all";
    try {
      render(<CalendarView view="week" date="2026-02-04" today="2026-02-04" items={[]} sessions={[]} layer="all" />);
      const all = toggle("All events");
      expect(all.getAttribute("aria-current") ?? all.getAttribute("aria-pressed")).toBeTruthy();
      fireEvent.click(toggle("My plan"));
      const target = h.push.mock.calls.length ? String(h.push.mock.calls[0][0]) : toggle("My plan").getAttribute("href")!;
      expect(target).not.toContain("layer=");
      expect(target).toContain("view=week");
    } finally {
      h.search = "view=week&date=2026-02-04";
    }
  });
});

describe("AC-7a.4 event detail triage actions", () => {
  const ev = {
    id: "ev-1", kind: "event", title: "Lab", start: "2026-02-04T15:00:00Z", end: "2026-02-04T16:00:00Z", allDay: false,
    calendars: [], triageClass: "optional", triageReason: "Looks like a social", kept: false,
  };
  const open = async (item: any) => {
    const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
    render(<CalendarView view="day" date="2026-02-04" today="2026-02-04" items={[item]} sessions={[]} layer="all" />);
    fireEvent.click(screen.getAllByRole("button").find((b) => b.getAttribute("aria-label")?.startsWith(`${item.title},`))!);
    return screen.getByRole("dialog", { name: item.title });
  };
  it("AC-7a.4 dialog shows the class and reason", async () => {
    const d = await open(ev);
    expect(d.textContent).toContain("Class: optional");
    expect(d.textContent).toContain("Looks like a social");
  });
  it.each([
    ["Always required", "always_required"], ["Skip this", "skip"], ["Skip all like this", "skip_all_like_this"],
  ])("AC-7a.4 %s PATCHes action=%s then refreshes", async (label, action) => {
    const d = await open(ev);
    fireEvent.click(within(d).getByRole("button", { name: label }));
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
    const c = lastCall();
    expect(c.url).toBe("/api/planner/triage/ev-1");
    expect(c.init.method).toBe("PATCH");
    expect(c.body).toEqual({ action });
  });
  it("AC-7a.4 sessions show no triage buttons", async () => {
    const d = await open({ id: "s1", kind: "session", title: "Study", start: ev.start, end: ev.end, allDay: false, status: "planned" });
    expect(within(d).queryByRole("button", { name: "Always required" })).toBeNull();
    expect(within(d).queryByRole("button", { name: "Skip this" })).toBeNull();
    expect(within(d).queryByRole("button", { name: "Skip all like this" })).toBeNull();
  });
});
