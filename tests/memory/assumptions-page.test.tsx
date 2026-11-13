// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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
    expect(text).toContain("35");
    expect(text).toContain("Organic Chemistry");
    expect(text).toContain("18:30");
    for (const name of [/wake|sleep/i, /meals/i, /jobs?/i, /commute/i, /classes/i, /routines/i]) {
      expect(screen.getAllByRole("heading", { name }).length).toBeGreaterThan(0);
    }
  });

  it("AC-2.2 with no profile renders defaults, a setup-not-done note and a Start setup button", () => {
    setup(null);
    expect(screen.getByText(/setup (is )?not (been )?(done|completed)|not (done|completed) setup|setup.*not done/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /start setup/i }) ?? screen.getByRole("link", { name: /start setup/i })).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: /routines/i }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Buffer (minutes)")).toBeTruthy();
  });

  it("AC-2.3 labels every routine Preferred and has no fixed/forced control", () => {
    setup();
    const labels = screen.getAllByText(/^Preferred$/);
    expect(labels.length).toBeGreaterThanOrEqual(5);
    expect(screen.queryByRole("checkbox", { name: /fixed|forced|force|must/i })).toBeNull();
    expect(screen.queryByLabelText(/fixed|forced|force/i)).toBeNull();
    expect(screen.queryByText(/\b(fixed|forced)\b/i)).toBeNull();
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

  it("AC-2.5 About you section has a Change in setup button posting the redoSetup action", async () => {
    const redo = vi.fn();
    setup(profile, redo);
    const about = screen.getByRole("heading", { name: /about you/i }).closest("section, fieldset, div") as HTMLElement;
    expect(about).toBeTruthy();
    const btn = screen.getAllByRole("button", { name: "Change in setup" })[0];
    expect(btn.closest("form")).toBeTruthy();
    fireEvent.click(btn);
    await waitFor(() => expect(redo).toHaveBeenCalled());
    expect(fetchMock).not.toHaveBeenCalled();
    void within;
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
