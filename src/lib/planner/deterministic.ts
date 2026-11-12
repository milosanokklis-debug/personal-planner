import { addDays, localDate, parseInstant, subtract, weekday, zonedToUtc, type Interval, type Period, type Slot } from "./slots";

export type PlanGoal = {
  id: string;
  kind: string;
  title: string;
  duration_min: number;
  frequency?: string | null;
  preferred_times?: string | null;
  deadline?: string | null;
  priority?: number;
};
type PlanInput = {
  goals: PlanGoal[];
  slots: Slot[];
  existingSessions: { goal_id?: string | null; start: string; end: string }[];
  periods: Period[];
  now: string;
  tz: string;
};
type PlanResult = {
  sessions: { goal_id: string; title: string; start: string; end: string }[];
  unplaced: { goal_id: string; reason: string }[];
};

const DAY = 86400000;
const RESTRICTED = new Set(["homework", "class", "work", "study", "job"]);
const STUDY = new Set(["homework", "study"]);

type Unit = "day" | "week" | "all";
function parseFrequency(f?: string | null): { unit: Unit; count: number } {
  const s = (f ?? "").trim().toLowerCase();
  if (s === "daily") return { unit: "day", count: 1 };
  if (s === "weekly") return { unit: "week", count: 1 };
  const m = /^(\d+)\s*x\s*\/\s*week$/.exec(s);
  if (m) return { unit: "week", count: Number(m[1]) };
  return { unit: "all", count: 1 };
}

function unitKey(unit: Unit, date: string): string {
  if (unit === "day") return date;
  if (unit === "week") return addDays(date, -((weekday(date) + 6) % 7));
  return "all";
}

function prefWindow(pref: string | null | undefined, date: string, tz: string): Interval | null {
  const p = (pref ?? "").trim().toLowerCase();
  let a: string, b: string;
  if (p === "morning") [a, b] = ["00:00", "12:00"];
  else if (p === "afternoon") [a, b] = ["12:00", "17:00"];
  else if (p === "evening") [a, b] = ["17:00", "24:00"];
  else {
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(p);
    if (!m) return null;
    [a, b] = [m[1], m[2]];
  }
  return [zonedToUtc(date, a, tz), zonedToUtc(date, b, tz)];
}

type Piece = { s: number; e: number; date: string };

function splitDays(free: Interval[], tz: string): Piece[] {
  const out: Piece[] = [];
  for (const [s0, e] of free) {
    let s = s0;
    while (s < e) {
      const date = localDate(s, tz);
      const next = zonedToUtc(addDays(date, 1), "00:00", tz);
      out.push({ s, e: Math.min(e, next), date });
      s = next;
    }
  }
  return out;
}

export function planDeterministic(input: PlanInput): PlanResult {
  const { tz } = input;
  const now = Date.parse(input.now);
  const periods = input.periods.map((p) => ({ ...p, s: parseInstant(p.start, tz), e: parseInstant(p.end, tz, true) }));
  const existing = input.existingSessions.map((x) => ({ goal_id: x.goal_id, s: Date.parse(x.start), e: Date.parse(x.end) }));

  let free: Interval[] = subtract(
    input.slots.map((x): Interval => [Math.max(Date.parse(x.start), now), Date.parse(x.end)]).filter(([s, e]) => e > s),
    existing.map((x): Interval => [x.s, x.e]),
  );
  const sessions: PlanResult["sessions"] = [];
  const unplaced: PlanResult["unplaced"] = [];

  const goals = input.goals.map((g, i) => ({ g, i })).sort((a, b) => (b.g.priority ?? 0) - (a.g.priority ?? 0) || a.i - b.i);

  for (const { g } of goals) {
    const { unit, count } = parseFrequency(g.frequency);
    if (typeof g.duration_min !== "number" || !Number.isFinite(g.duration_min) || g.duration_min <= 0) {
      unplaced.push({ goal_id: g.id, reason: "invalid duration" });
      continue;
    }
    const dur = g.duration_min * 60000;
    const deadline = g.deadline ? parseInstant(g.deadline, tz, true) : Infinity;
    if (Number.isNaN(deadline)) {
      unplaced.push({ goal_id: g.id, reason: "invalid deadline" });
      continue;
    }
    const blocked: Interval[] = [];
    if (RESTRICTED.has(g.kind)) {
      for (const p of periods) if (p.kind === "break" || p.kind === "holiday") blocked.push([p.s, p.e]);
    }
    const finals = STUDY.has(g.kind) && unit === "week" ? periods.filter((p) => p.kind === "finals" && p.s > now) : [];
    const boosted = (piece: Piece) => finals.some((f) => piece.e > f.s - 14 * DAY && piece.s < f.s);

    const usable = () =>
      splitDays(
        subtract(free, blocked).map(([s, e]): Interval => [s, Math.min(e, deadline)]).filter(([s, e]) => e > s),
        tz,
      ).filter((p) => p.e - p.s >= dur);

    const used = new Map<string, number>();
    const usedDays = new Set<string>();
    for (const x of existing) {
      if (x.goal_id !== g.id) continue;
      const k = unitKey(unit, localDate(x.s, tz));
      used.set(k, (used.get(k) ?? 0) + 1);
      usedDays.add(localDate(x.s, tz));
    }

    const first = usable();
    if (first.length === 0) {
      unplaced.push({ goal_id: g.id, reason: "no free time available" });
      continue;
    }
    const target = new Map<string, number>();
    for (const p of first) {
      const k = unitKey(unit, p.date);
      target.set(k, Math.max(target.get(k) ?? 0, boosted(p) ? Math.max(count, 3) : count));
    }
    let missing = 0;
    let wanted = 0;
    for (const [k, t] of [...target.entries()].sort()) {
      const need = t - (used.get(k) ?? 0);
      for (let n = 0; n < need; n++) {
        wanted++;
        let best: { s: number; miss: number; day: number; date: string } | null = null;
        for (const p of usable()) {
          if (unitKey(unit, p.date) !== k) continue;
          const w = prefWindow(g.preferred_times, p.date, tz);
          let s = p.s;
          let miss = 0;
          if (w) {
            const ws = Math.max(p.s, w[0]);
            if (ws < w[1] && ws + dur <= p.e) s = ws;
            else miss = 1;
          }
          const c = { s, miss, day: usedDays.has(p.date) ? 1 : 0, date: p.date };
          if (!best || c.miss < best.miss || (c.miss === best.miss && (c.day < best.day || (c.day === best.day && c.s < best.s)))) best = c;
        }
        if (!best) {
          missing++;
          continue;
        }
        free = subtract(free, [[best.s, best.s + dur]]);
        usedDays.add(best.date);
        sessions.push({
          goal_id: g.id,
          title: g.title,
          start: new Date(best.s).toISOString(),
          end: new Date(best.s + dur).toISOString(),
        });
      }
    }
    if (missing > 0) unplaced.push({ goal_id: g.id, reason: `only ${wanted - missing} of ${wanted} sessions fit in free time` });
  }
  sessions.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { sessions, unplaced };
}
