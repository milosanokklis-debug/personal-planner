import { describe, expect, it } from "vitest";
import { buildGoalPayload, emptyFormState, formStateFromGoal, type FormState } from "@/components/goals/payload";
import { validateGoalInput } from "@/lib/goals/schema";

const base = (): FormState => ({ ...emptyFormState("personal"), title: "Read" });
const ok = (s: FormState) => {
  const r = buildGoalPayload(s);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.payload as Record<string, any>;
};

describe("buildGoalPayload", () => {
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

describe("formStateFromGoal", () => {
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
