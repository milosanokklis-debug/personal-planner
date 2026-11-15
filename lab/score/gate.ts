import type { Violation } from "@/lib/planner/place/types";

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

const find = (cal: CalBlock[], ref: string | undefined, title: string, category?: string) => {
  const byRef = ref === undefined ? [] : cal.filter((c) => c.ref === ref);
  return byRef.length ? byRef : cal.filter((c) => c.title === title && (!category || c.category === category));
};

export function gate(run: GateRun): { pass: boolean; reasons: string[] } {
  const { calendar: cal, validation, inputs: inp } = run;
  const tz = inp.tz ?? "UTC";
  const reasons: string[] = [];
  for (const v of validation) if (v.severity === "error" && !(v.code === "overlap" && !v.placed)) reasons.push(`blocking validation error ${v.code}: ${v.text}`);

  const protectedRefs = new Set<string>();
  const keep = (kind: string, p: { ref?: string; title: string; start: string; end: string; category?: string }) => {
    if (p.ref) protectedRefs.add(p.ref);
    const hit = find(cal, p.ref, p.title, p.category);
    if (!hit.length) reasons.push(`${kind} block "${p.title}" is missing`);
    else if (!hit.some((h) => ms(h.start) === ms(p.start) && ms(h.end) === ms(p.end))) reasons.push(`${kind} block "${p.title}" was moved or resized`);
  };
  inp.frozen.forEach((f) => keep("frozen", f));
  inp.fixed.forEach((f) => keep("fixed", f));

  const sorted = [...cal].sort((a, b) => ms(a.start) - ms(b.start));
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length && ms(sorted[j].start) < ms(sorted[i].end); j++) {
      const [a, b] = [sorted[i], sorted[j]];
      if (a.ref && b.ref && protectedRefs.has(a.ref) && protectedRefs.has(b.ref)) continue;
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
      for (const d of mine.length ? (full.length ? full : all) : []) if ((perDay.get(d) ?? 0) < r.minMin) reasons.push(`sleep on ${d} is ${perDay.get(d) ?? 0} min, below its minimum ${r.minMin}`);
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
    if (!t.due || (t.estimateMin ?? 0) > (ms(t.due) - ms(inp.window.start)) / 60000 || room <= 0) continue;
    for (const c of cal.filter((c) => c.ref === t.ref)) if (ms(c.end) > ms(t.due)) reasons.push(`task "${t.title}" ends after its due time ${t.due}`);
  }
  return { pass: reasons.length === 0, reasons };
}
