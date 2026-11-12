// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalsView } from "@/components/goals/goals-view";
import type { GoalItem } from "@/components/goals/types";
import { buildGoalPayload, emptyFormState, formStateFromGoal, type FormState } from "@/components/goals/payload";
import { validateGoalInput } from "@/lib/goals/schema";

const base = (): FormState => ({ ...emptyFormState("personal"), title: "Read" });
const ok = (s: FormState) => {
  const r = buildGoalPayload(s);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.payload as Record<string, unknown>;
};

describe("AC-4.1 buildGoalPayload", () => {
  it("builds a valid minimal payload the server accepts", () => {
    const p = ok(base());
    expect(p).toMatchObject({ kind: "personal", title: "Read", duration_min: null, frequency: null, deadline: null, constraints: [], active: 1 });
    expect(p.preferred_times).toBeUndefined();
    expect(validateGoalInput(p).ok).toBe(true);
  });

  it("builds a full payload", () => {
    const p = ok({ ...base(), durationMin: "30", frequencyMode: "daily", days: [0, 2], windows: [{ from: "18:00", to: "20:00" }], deadline: "2026-12-01", priority: 2, notes: "n" });
    expect(p).toMatchObject({ duration_min: 30, frequency: "daily", deadline: "2026-12-01", priority: 2, notes: "n", preferred_times: { days: [0, 2], windows: [{ from: "18:00", to: "20:00" }] } });
    expect(validateGoalInput(p).ok).toBe(true);
  });

  it("rejects invalid fields", () => {
    const cases: [Partial<FormState>, string][] = [
      [{ title: "  " }, "title"],
      [{ title: "x".repeat(121) }, "title"],
      [{ durationMin: "4" }, "durationMin"],
      [{ durationMin: "721" }, "durationMin"],
      [{ durationMin: "1.5" }, "durationMin"],
      [{ frequencyMode: "perweek", perWeek: "0" }, "perWeek"],
      [{ frequencyMode: "perweek", perWeek: "15" }, "perWeek"],
      [{ deadline: "2026-02-30" }, "deadline"],
      [{ deadline: "tomorrow" }, "deadline"],
      [{ windows: [{ from: "18:00", to: "" }] }, "windows"],
      [{ boundaries: [{ type: "not_before", time: "", from: "", to: "", days: [] }] }, "boundaries"],
      [{ boundaries: [{ type: "shift", time: "", from: "09:00", to: "17:00", days: [] }] }, "boundaries"],
      [{ notes: "x".repeat(1001) }, "notes"],
    ];
    for (const [patch, key] of cases) {
      const r = buildGoalPayload({ ...base(), ...patch });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors[key]).toBeTruthy();
    }
  });

  it("emits not_before 07:00 without days", () => {
    const p = ok({ ...base(), boundaries: [{ type: "not_before", time: "07:00", from: "", to: "", days: [] }] });
    expect(p.constraints).toEqual([{ type: "not_before", time: "07:00" }]);
  });

  it("emits shift boundary", () => {
    const p = ok({ ...base(), boundaries: [{ type: "shift", time: "", from: "09:00", to: "17:00", days: [0, 1] }] });
    expect(p.constraints).toEqual([{ type: "shift", days: [0, 1], from: "09:00", to: "17:00" }]);
    expect(validateGoalInput(p).ok).toBe(true);
  });

  it("emits 3x/week", () => {
    expect(ok({ ...base(), frequencyMode: "perweek", perWeek: "3" }).frequency).toBe("3x/week");
  });
});

describe("AC-4.1 formStateFromGoal", () => {
  it("round-trips a goal", () => {
    const goal = {
      kind: "gym", title: "Lift", notes: "heavy", duration_min: 45, frequency: "4x/week",
      preferred_times: { days: [1, 3], windows: [{ from: "06:00", to: "08:00" }] },
      constraints: [
        { type: "not_after" as const, time: "21:00", days: [5] },
        { type: "shift" as const, days: [0], from: "09:00", to: "17:00" },
      ],
      deadline: "2026-12-31", priority: 3, active: 0,
    };
    const s = formStateFromGoal(goal);
    expect(s.frequencyMode).toBe("perweek");
    expect(s.perWeek).toBe("4");
    expect(s.active).toBe(false);
    expect(ok(s)).toMatchObject({ ...goal });
  });
});

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
});

const goal = (over: Partial<GoalItem>): GoalItem => ({
  id: "g1", user_id: "u", kind: "personal", title: "Read", notes: null, duration_min: 30, frequency: "3x/week",
  preferred_times: null, constraints: null, deadline: null, priority: 0, active: 1, created_at: "", updated_at: "", ...over,
});
const tabs = () => screen.getAllByRole("tab");
const open = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

describe("AC-4.2 GoalsView render", () => {
  const list = [
    goal({ id: "a", title: "Read" }),
    goal({ id: "b", kind: "gym", title: "Lift", constraints: [{ type: "not_before", time: "07:00" }] }),
    goal({ id: "c", kind: "necessity", title: "Sleep" }),
    goal({ id: "d", kind: "job", title: "Tutor" }),
  ];

  it("shows four tabs and only the active tab's kinds", () => {
    render(<GoalsView goals={list} />);
    expect(tabs().map((t) => t.textContent)).toEqual(["Goals", "Necessities", "Jobs", "Work"]);
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.getByText("Lift")).toBeTruthy();
    expect(screen.getByText("Not before 07:00")).toBeTruthy();
    expect(screen.queryByText("Sleep")).toBeNull();
    open("Necessities");
    expect(screen.getByText("Sleep")).toBeTruthy();
    expect(screen.queryByText("Read")).toBeNull();
  });

  it("shows an empty state with an Add button on an empty tab", () => {
    render(<GoalsView goals={list} />);
    open("Work");
    expect(screen.getByText("No work yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add work item/ })).toBeTruthy();
  });
});

describe("AC-4.3 goal form dialog", () => {
  it("shows inline errors and does not POST when invalid", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalsView goals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Add goal/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add goal" }));
    expect((await within(dialog).findByText(/Title must be 1-120/)).textContent).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(dialog).getByLabelText("Title"));
    expect(within(dialog).getByLabelText("Title").getAttribute("aria-describedby")).toBe("goal-title-error");
  });

  it("uses native radios for priority", async () => {
    render(<GoalsView goals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Add goal/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("radio")).toHaveLength(4);
  });

  it("POSTs the documented shape, including a boundary from the builder, then refreshes", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalsView goals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Add goal/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Gym" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add boundary" }));
    fireEvent.change(within(dialog).getByLabelText("Boundary 1 time"), { target: { value: "07:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add goal" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/goals");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toMatchObject({ kind: "personal", title: "Gym", constraints: [{ type: "not_before", time: "07:00" }] });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("confirms before DELETE", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalsView goals={[goal({ id: "a", title: "Read" })]} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Read" }));
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/goals/a", { method: "DELETE" }));
  });
});
