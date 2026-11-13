// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { migrate, openDb } from "@/lib/db";
import { createMemory } from "@/lib/memory";
import { AssumptionsView } from "@/components/memory/assumptions-view";
import type { UserProfile } from "@/lib/profile/types";

const boundaries = { sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: 10 };
const plannerProfile: Record<string, unknown> = {
  routines: { breakfast: { start: "07:30", end: "09:00", minMin: 20 } },
};
const profile: UserProfile = {
  version: 1,
  sleep: { wake: "06:45", bed: "22:30" },
  meals: { breakfast: { time: "07:15", minutes: 25 }, lunch: "dont_care", dinner: { time: "18:30", minutes: 45 } },
  jobs: [{ name: "Cafe Barista", mode: "in_person", days: ["mon", "tue"], start: "09:00", end: "17:00", commuteMin: 35 }],
  school: { enrolled: true, classes: [{ name: "Organic Chemistry", days: ["wed"], start: "10:00", end: "11:30" }] },
  status: "completed",
};

const state: { db: ReturnType<typeof openDb> | null } = { db: null };
const getUserProfileMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u-1" }) }));
vi.mock("@/lib/db", async (orig) => ({ ...((await orig()) as object), getDb: () => state.db }));
vi.mock("@/lib/profile", () => ({ getUserProfile: (...a: unknown[]) => getUserProfileMock(...a) }));
vi.mock("@/app/onboarding/actions", () => ({ redoSetup: vi.fn() }));

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function aboutSection(title: string): HTMLElement {
  const about = screen.getByRole("heading", { name: /about you/i }).closest("[data-slot=card]") as HTMLElement;
  return within(about).getByRole("heading", { level: 3, name: title }).closest("section") as HTMLElement;
}

function setup(p: UserProfile | null = profile, redoSetup: () => void | Promise<void> = vi.fn()) {
  render(
    <AssumptionsView
      profile={p}
      redoSetup={redoSetup}
      initialPlannerProfile={plannerProfile}
      initialBoundaries={boundaries}
    />,
  );
  return redoSetup;
}

describe("assumptions page", () => {
  it("AC-2.1 renders wake/sleep, meals, job, commute and classes as readable assumptions", () => {
    setup();
    const text = document.body.textContent ?? "";
    expect(text).toContain("06:45");
    expect(text).toContain("22:30");
    expect(text).toContain("Cafe Barista");
    expect(text).toMatch(/35\s*min/);
    expect(text).toContain("Organic Chemistry");
    expect(text).toContain("18:30");
    for (const name of [/wake|sleep/i, /meals/i, /jobs?/i, /commute/i, /classes/i, /routines/i]) {
      expect(screen.getAllByRole("heading", { name }).length).toBeGreaterThan(0);
    }
  });

  it("AC-2.2 with no profile renders defaults, a setup-not-done note and a Start setup button", async () => {
    const redo = vi.fn();
    setup(null, redo);
    expect(screen.getByText(/setup (is )?not (been )?(done|completed)|not (done|completed) setup|setup.*not done/i)).toBeTruthy();
    const start = screen.queryByRole("button", { name: /start setup/i }) ?? screen.queryByRole("link", { name: /start setup/i });
    expect(start).toBeTruthy();
    if (start!.tagName === "A") expect(start!.getAttribute("href")).toMatch(/onboarding/);
    else fireEvent.click(start!);
    if (start!.tagName !== "A") await waitFor(() => expect(redo).toHaveBeenCalled());
    expect((screen.getByLabelText("Buffer (minutes)") as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Breakfast start") as HTMLInputElement).value).toMatch(/\d\d:\d\d/);
    expect(screen.getAllByRole("heading", { name: /routines/i }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Buffer (minutes)")).toBeTruthy();
  });

  it("AC-2.3 labels routines Preferred and has no fixed/forced control", () => {
    setup();
    expect(within(aboutSection("Routines")).getAllByText(/^Preferred$/)).toHaveLength(1);
    expect(within(aboutSection("Wake and sleep")).getAllByText(/^Preferred$/)).toHaveLength(1);
    expect(within(aboutSection("Meals")).getAllByText(/^Preferred$/)).toHaveLength(1);
    expect(screen.queryByRole("checkbox", { name: /fixed|forced|force|must/i })).toBeNull();
    expect(screen.queryByLabelText(/fixed|forced|force/i)).toBeNull();
    expect(screen.queryByText(/\b(fixed|forced)\b/i)).toBeNull();
  });

  it("AC-2.3 jobs, commute and classes have no Preferred badge", () => {
    setup();
    for (const title of ["Jobs", "Commute", "Classes"]) {
      expect(within(aboutSection(title)).queryByText(/^Preferred$/)).toBeNull();
    }
  });

  it("AC-2.4 shows no Memories, Add memory, Proposed or Learned preferences text", () => {
    setup();
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Memories/);
    expect(text).not.toMatch(/Add memory/);
    expect(text).not.toMatch(/Proposed by the planner/);
    expect(text).not.toMatch(/Learned preferences/);
    expect(screen.queryByLabelText("What should the planner remember?")).toBeNull();
  });

  it("AC-2.5 About you has several Change in setup buttons; only Confirm calls redoSetup", async () => {
    const redo = vi.fn();
    setup(profile, redo);
    const about = screen.getByRole("heading", { name: /about you/i }).closest("[data-slot=card]") as HTMLElement;
    expect(about).toBeTruthy();
    const btns = within(about).getAllByRole("button", { name: "Change in setup" });
    expect(btns.length).toBeGreaterThan(1);
    const section = btns[0].closest("section") as HTMLElement;
    fireEvent.click(btns[0]);
    expect(within(section).getByText("Redo setup? Your answers are kept")).toBeTruthy();
    expect(redo).not.toHaveBeenCalled();
    fireEvent.click(within(section).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(redo).toHaveBeenCalledTimes(1));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-2.5 Cancel hides the confirm and never calls redoSetup", () => {
    const redo = vi.fn();
    setup(profile, redo);
    const section = aboutSection("Meals");
    fireEvent.click(within(section).getByRole("button", { name: "Change in setup" }));
    fireEvent.click(within(section).getByRole("button", { name: "Cancel" }));
    expect(within(section).queryByText("Redo setup? Your answers are kept")).toBeNull();
    expect(within(section).queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(within(section).getByRole("button", { name: "Change in setup" })).toBeTruthy();
    expect(redo).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-2.6 editing a routine window PUTs /api/planner/profile and boundaries still save", async () => {
    setup();
    fireEvent.change(screen.getByLabelText("Breakfast start"), { target: { value: "08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText("Saved");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/planner/profile");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body).routines.breakfast.start).toBe("08:00");

    fireEvent.change(screen.getByLabelText("Buffer (minutes)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save boundaries" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(2));
    const [bUrl, bInit] = fetchMock.mock.calls[1];
    expect(bUrl).toBe("/api/planner/boundaries");
    expect(bInit.method).toBe("PUT");
    expect(JSON.parse(bInit.body)).toEqual({ ...boundaries, bufferMin: 15 });
  });
});

describe("memory page (server component)", () => {
  it("AC-2.4/AC-2.5 hides memories even when rows exist and passes getUserProfile result to the view", async () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-1", "sub", "u@x.test");
    createMemory(db, "u-1", { kind: "preference", content: "Likes deep work before noon" });
    state.db = db;
    getUserProfileMock.mockReturnValue(profile);
    const { default: Page } = await import("@/app/(app)/memory/page");
    render(await Page());
    const text = document.body.textContent ?? "";
    for (const t of ["Memories", "Add memory", "Proposed by the planner", "Learned preferences", "Likes deep work"]) {
      expect(text).not.toContain(t);
    }
    expect(getUserProfileMock).toHaveBeenCalledWith(db, "u-1");
    expect(text).toContain("Cafe Barista");
    expect(text).toContain("Organic Chemistry");
  });
});
