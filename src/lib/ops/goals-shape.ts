/** Schedule goals shape and validation; no Node or DB imports, so the settings form can use it too. */
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAYS)[number];
export type Window = { start: string; end: string };
export type ProtectedTime = { days: DayKey[]; start: string; end: string; label?: string };
export type ScheduleGoals = {
  workingHours: Record<DayKey, Window | null>;
  protected: ProtectedTime[];
  dailyCeilingHours: number;
};

export const DEFAULT_GOALS: ScheduleGoals = {
  workingHours: {
    mon: { start: "09:00", end: "17:00" }, tue: { start: "09:00", end: "17:00" }, wed: { start: "09:00", end: "17:00" },
    thu: { start: "09:00", end: "17:00" }, fri: { start: "09:00", end: "17:00" }, sat: null, sun: null,
  },
  protected: [],
  dailyCeilingHours: 4,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Minutes after local midnight of "HH:MM". */
export const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function window(v: unknown, where: string): { ok: true; value: Window } | { ok: false; error: string } {
  const w = v as Partial<Window> | null;
  if (!w || typeof w !== "object" || typeof w.start !== "string" || typeof w.end !== "string" || !TIME.test(w.start) || !TIME.test(w.end))
    return { ok: false, error: `${where}: times must be HH:MM (24-hour)` };
  if (minutesOf(w.end) <= minutesOf(w.start)) return { ok: false, error: `${where}: end must be after start` };
  return { ok: true, value: { start: w.start, end: w.end } };
}

export function validateGoals(b: unknown): { ok: true; value: ScheduleGoals } | { ok: false; error: string } {
  const g = (b ?? {}) as Record<string, unknown>;
  const wh = g.workingHours as Record<string, unknown> | undefined;
  if (!wh || typeof wh !== "object") return { ok: false, error: "workingHours is required" };
  const extra = Object.keys(wh).find((k) => !(DAYS as readonly string[]).includes(k));
  if (extra) return { ok: false, error: `unknown weekday ${extra}` };
  const workingHours = {} as ScheduleGoals["workingHours"];
  for (const d of DAYS) {
    if (!(d in wh)) return { ok: false, error: `workingHours.${d} is required (null for a day off)` };
    if (wh[d] === null) { workingHours[d] = null; continue; }
    const w = window(wh[d], `workingHours.${d}`);
    if (!w.ok) return w;
    workingHours[d] = w.value;
  }
  if (!Array.isArray(g.protected) || g.protected.length > 50) return { ok: false, error: "protected must be a list (at most 50)" };
  const prot: ProtectedTime[] = [];
  for (const [i, p] of (g.protected as Record<string, unknown>[]).entries()) {
    const days = p?.days;
    if (!Array.isArray(days) || !days.length || days.some((d) => !(DAYS as readonly string[]).includes(d as string)))
      return { ok: false, error: `protected[${i}].days must list weekdays (mon..sun)` };
    const w = window(p, `protected[${i}]`);
    if (!w.ok) return w;
    const label = typeof p.label === "string" && p.label.trim() ? p.label.trim().slice(0, 80) : undefined;
    prot.push({ days: [...new Set(days as DayKey[])], ...w.value, ...(label ? { label } : {}) });
  }
  const c = g.dailyCeilingHours;
  if (typeof c !== "number" || !Number.isFinite(c) || c < 0.5 || c > 16) return { ok: false, error: "dailyCeilingHours must be a number from 0.5 to 16" };
  return { ok: true, value: { workingHours, protected: prot, dailyCeilingHours: c } };
}
