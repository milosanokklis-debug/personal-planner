import type { Violation } from "@/lib/planner/place/types";
import { addDays, parseInstant, zonedToUtc } from "@/lib/planner/slots";

export type CalBlock = { title: string; start: string; end: string; category: string; ref?: string };
export type GateInputs = {
  window: { start: string; end: string };
  tz?: string;
  frozen: { ref?: string; title: string; start: string; end: string; category: string }[];
  fixed: { ref?: string; title: string; start: string; end: string }[];
  routines: { ref?: string; kind: string; windowStart: string; windowEnd: string; minMin: number }[];
  tasks: { ref?: string; title: string; due?: string; estimateMin?: number }[];
  freeFloorMin: number;
  chunk: { minMin: number; maxMin: number };
};
export type GateRun = { calendar: CalBlock[]; validation: Violation[]; inputs: GateInputs };

export const ms = (s: string) => Date.parse(s);
const WIDEN_MIN = 120;

/** Local date ("YYYY-MM-DD") and minutes since local midnight of an instant. */
export function localOf(iso: string, tz = "UTC"): { day: string; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const hhmm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const inWin = (m: number, a: number, b: number) => (a <= b ? m >= a && m <= b : m >= a || m <= b);

const find = (cal: CalBlock[], ref: string | undefined, title: string) => {
  const byRef = ref === undefined ? [] : cal.filter((c) => c.ref === ref);
  return byRef.length ? byRef : cal.filter((c) => c.title === title);
};

/** Minutes of local day `d`, inside the sleep window and the planned span, that no fixed, frozen or already-placed sleep block covers. */
function roomOf(inp: GateInputs, r: GateInputs["routines"][number], d: string, mine: CalBlock[]): number {
  const tz = inp.tz ?? "UTC";
  const wraps = r.windowStart > r.windowEnd;
  const lo = Math.max(zonedToUtc(d, "00:00", tz), ms(inp.window.start));
  const hi = Math.min(zonedToUtc(addDays(d, 1), "00:00", tz), ms(inp.window.end));
  let free: [number, number][] = [];
  for (const e of [addDays(d, -1), d]) {
    const a = Math.max(lo, zonedToUtc(e, r.windowStart, tz)), z = Math.min(hi, zonedToUtc(wraps ? addDays(e, 1) : e, r.windowEnd, tz));
    if (z > a) free.push([a, z]);
  }
  for (const x of [...inp.fixed, ...inp.frozen, ...mine]) {
    const [xs, xe] = [ms(x.start), ms(x.end)];
    free = free.flatMap(([a, z]) => (xe <= a || xs >= z ? [[a, z] as [number, number]] : [[a, Math.min(z, xs)], [Math.max(a, xe), z]].filter(([p, q]) => q > p) as [number, number][]));
  }
  return free.reduce((n, [a, z]) => n + (z - a) / 60000, 0);
}

export function gate(run: GateRun): { pass: boolean; reasons: string[] } {
  const { calendar: cal, validation, inputs: inp } = run;
  const tz = inp.tz ?? "UTC";
  const reasons: string[] = [];
  for (const v of validation) if (v.severity === "error" && !(v.code === "overlap" && !v.placed)) reasons.push(`blocking validation error ${v.code}: ${v.text}`);

  const keep = (kind: string, p: { ref?: string; title: string; start: string; end: string; category?: string }) => {
    const hit = find(cal, p.ref, p.title);
    if (!hit.length) reasons.push(`${kind} block "${p.title}" is missing`);
    else if (!hit.some((h) => ms(h.start) === ms(p.start) && ms(h.end) === ms(p.end))) reasons.push(`${kind} block "${p.title}" was moved or resized`);
  };
  inp.frozen.forEach((f) => keep("frozen", f));
  inp.fixed.forEach((f) => keep("fixed", f));

  // The planner's rule (validate.ts): an overlap fails only when a block was placed by the planner, not fixed, soft or frozen.
  const same = (b: CalBlock, p: { ref?: string; title: string; start: string; end: string }) => (p.ref ? b.ref === p.ref : b.title === p.title) && ms(b.start) === ms(p.start) && ms(b.end) === ms(p.end);
  const placed = (b: CalBlock) => b.category !== "fixed" && b.category !== "soft" && !inp.frozen.some((f) => same(b, f)) && !inp.fixed.some((f) => same(b, f));
  const sorted = [...cal].sort((a, b) => ms(a.start) - ms(b.start));
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length && ms(sorted[j].start) < ms(sorted[i].end); j++) {
      const [a, b] = [sorted[i], sorted[j]];
      if (!placed(a) && !placed(b)) continue;
      reasons.push(`overlap between "${a.title}" and "${b.title}" at ${b.start}`);
    }

  for (const r of inp.routines) {
    const mine = cal.filter((c) => c.ref === r.ref);
    if (r.kind === "sleep") {
      if (!mine.length) reasons.push("sleep block is missing");
      const perDay = new Map<string, number>();
      for (const c of mine) { const d = localOf(c.start, tz).day; perDay.set(d, (perDay.get(d) ?? 0) + (ms(c.end) - ms(c.start)) / 60000); }
      // a night counts when its whole local day lies inside the window; a window with none checks every day it touches
      const ws = localOf(inp.window.start, tz), we = localOf(inp.window.end, tz);
      const all: string[] = [];
      for (let t = ms(inp.window.start); t < ms(inp.window.end); t += 86400000) { const d = localOf(new Date(t).toISOString(), tz).day; if (!all.includes(d)) all.push(d); }
      const full = all.filter((d) => (d > ws.day || ws.min === 0) && d < we.day);
      for (const d of mine.length ? (full.length ? full : all) : []) {
        const got = perDay.get(d) ?? 0;
        if (got >= r.minMin) continue;
        // shortcut: a night cut by the window end is detected by a sleep block ending at the window end; upgrade if the planner windows change.
        if (mine.some((c) => localOf(c.start, tz).day === d && ms(c.end) === ms(inp.window.end))) continue;
        const warned = validation.some((v) => (v.code === "routine-short" as string || v.code === "routine-missing") && v.ref === r.ref && v.date === d);
        if (warned && roomOf(inp, r, d, mine) < r.minMin - got) continue; // the planner warned and fixed or past time left no room
        reasons.push(`sleep on ${d} is ${got} min, below its minimum ${r.minMin}`);
      }
      continue; // sleep is never widened and a sleep block may run past its window
    }
    const a = hhmm(r.windowStart) - WIDEN_MIN, z = hhmm(r.windowEnd) + WIDEN_MIN;
    const [lo, hi] = [(a + 1440) % 1440, z % 1440];
    for (const c of mine) {
      const s = localOf(c.start, tz).min, e = localOf(c.end, tz).min;
      if (!(inWin(s, lo, hi) && inWin(e, lo, hi))) reasons.push(`routine "${c.title}" is outside its ${r.windowStart}-${r.windowEnd} window beyond ${WIDEN_MIN / 60}h widening`);
    }
  }

  const room = (ms(inp.window.end) - ms(inp.window.start)) / 60000;
  for (const t of inp.tasks) {
    // A date-only due means the end of that local day, as in the planner.
    const due = t.due ? parseInstant(t.due, tz, true) : NaN;
    if (Number.isNaN(due) || (t.estimateMin ?? 0) > (due - ms(inp.window.start)) / 60000 || room <= 0) continue;
    for (const c of cal.filter((c) => c.ref === t.ref)) if (ms(c.end) > due) reasons.push(`task "${t.title}" ends after its due time ${t.due}`);
  }
  return { pass: reasons.length === 0, reasons };
}
