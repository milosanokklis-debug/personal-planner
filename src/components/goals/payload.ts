import { validateGoalInput, type Constraint } from "@/lib/goals/schema";

export type BoundaryRow = {
  type: "not_before" | "not_after" | "shift";
  time: string;
  from: string;
  to: string;
  days: number[];
};

export type FormState = {
  kind: string;
  title: string;
  durationMin: string;
  frequencyMode: "none" | "daily" | "weekly" | "once" | "perweek";
  perWeek: string;
  days: number[];
  windows: { from: string; to: string }[];
  deadline: string;
  priority: number;
  boundaries: BoundaryRow[];
  notes: string;
  active: boolean;
};

type GoalLike = {
  kind: string;
  title: string;
  notes: string | null;
  duration_min: number | null;
  frequency: string | null;
  preferred_times: { days?: number[]; windows?: { from: string; to: string }[] } | null;
  constraints: Constraint[] | null;
  deadline: string | null;
  priority: number;
  active: number | boolean;
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function emptyFormState(kind = "personal"): FormState {
  return {
    kind, title: "", durationMin: "", frequencyMode: "none", perWeek: "3", days: [], windows: [],
    deadline: "", priority: 0, boundaries: [], notes: "", active: true,
  };
}

export function formStateFromGoal(goal: GoalLike): FormState {
  const s = emptyFormState(goal.kind);
  s.title = goal.title;
  s.notes = goal.notes ?? "";
  s.durationMin = goal.duration_min == null ? "" : String(goal.duration_min);
  s.deadline = goal.deadline ?? "";
  s.priority = goal.priority;
  s.active = goal.active === true || goal.active === 1;
  const f = goal.frequency;
  if (f === "daily" || f === "weekly" || f === "once") s.frequencyMode = f;
  else if (f) {
    const m = /^(\d+)x\/week$/.exec(f);
    if (m) {
      s.frequencyMode = "perweek";
      s.perWeek = m[1];
    }
  }
  s.days = [...(goal.preferred_times?.days ?? [])];
  s.windows = (goal.preferred_times?.windows ?? []).map((w) => ({ from: w.from, to: w.to }));
  s.boundaries = (goal.constraints ?? []).map((c): BoundaryRow =>
    c.type === "shift"
      ? { type: "shift", time: "", from: c.from, to: c.to, days: [...c.days] }
      : { type: c.type, time: c.time, from: "", to: "", days: [...(c.days ?? [])] },
  );
  return s;
}

export function buildGoalPayload(
  state: FormState,
): { ok: true; payload: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const title = state.title.trim();
  if (title.length < 1 || title.length > 120) errors.title = "Title must be 1-120 characters.";

  let duration: number | null = null;
  const dur = state.durationMin.trim();
  if (dur !== "") {
    const n = /^\d+$/.test(dur) ? Number(dur) : NaN;
    if (!Number.isInteger(n) || n < 5 || n > 720) errors.durationMin = "Duration must be a whole number of minutes, 5-720.";
    else duration = n;
  }

  let frequency: string | null = null;
  if (state.frequencyMode === "perweek") {
    const p = state.perWeek.trim();
    const n = /^\d+$/.test(p) ? Number(p) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 14) errors.perWeek = "Times per week must be a whole number, 1-14.";
    else frequency = `${n}x/week`;
  } else if (state.frequencyMode !== "none") frequency = state.frequencyMode;

  const deadline = state.deadline.trim();
  if (deadline !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) errors.deadline = "Deadline must be a date (YYYY-MM-DD).";

  const windows: { from: string; to: string }[] = [];
  for (const w of state.windows) {
    if (w.from === "" && w.to === "") continue;
    if (!TIME.test(w.from) || !TIME.test(w.to)) {
      errors.windows = "Each preferred window needs a start and end time.";
      break;
    }
    windows.push({ from: w.from, to: w.to });
  }

  const constraints: Constraint[] = [];
  for (const b of state.boundaries) {
    if (b.type === "shift") {
      if (b.days.length === 0 || !TIME.test(b.from) || !TIME.test(b.to)) {
        errors.boundaries = "A shift needs at least one day and start and end times.";
        break;
      }
      constraints.push({ type: "shift", days: [...b.days], from: b.from, to: b.to });
    } else {
      if (!TIME.test(b.time)) {
        errors.boundaries = "Each boundary needs a time.";
        break;
      }
      constraints.push(
        b.days.length ? { type: b.type, time: b.time, days: [...b.days] } : { type: b.type, time: b.time },
      );
    }
  }

  if (state.notes.length > 1000) errors.notes = "Notes must be at most 1000 characters.";

  const payload: Record<string, unknown> = {
    kind: state.kind,
    title,
    notes: state.notes.trim() === "" ? null : state.notes,
    duration_min: duration,
    frequency,
    constraints,
    deadline: deadline === "" ? null : deadline,
    priority: state.priority,
    active: state.active ? 1 : 0,
  };
  if (state.days.length || windows.length) {
    const pt: { days?: number[]; windows?: { from: string; to: string }[] } = {};
    if (state.days.length) pt.days = [...state.days];
    if (windows.length) pt.windows = windows;
    payload.preferred_times = pt;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  // Final guard: mirror the server so valid-looking state never 400s (e.g. impossible dates).
  const v = validateGoalInput(payload);
  if (!v.ok) {
    const key = /deadline/.test(v.error) ? "deadline" : /^(kind|priority)/.test(v.error) ? "title" : "title";
    return { ok: false, errors: { [key]: v.error } };
  }
  return { ok: true, payload };
}
