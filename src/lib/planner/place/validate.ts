import { DEFAULT_FLOOR_MIN, MIN, instant, localDays, lowFreeDays, routineWindow, tzOf } from "./overflow";
import type { PlaceInput, PlaceResult, PlacedBlock, Violation } from "./types";

const ms = (iso: string) => Date.parse(iso);

function findOverlaps(blocks: PlacedBlock[], input: PlaceInput): Violation[] {
  const frozen = new Set(input.frozen.map((f) => `${f.ref}|${ms(f.start)}|${ms(f.end)}`));
  const isPlaced = (b: PlacedBlock) => b.category !== "fixed" && b.category !== "soft" && !frozen.has(`${b.ref}|${ms(b.start)}|${ms(b.end)}`);
  const sorted = [...blocks].sort((a, b) => ms(a.start) - ms(b.start));
  const out: Violation[] = [];
  let last = sorted[0];
  for (const b of sorted.slice(1)) {
    if (ms(b.start) < ms(last.end)) {
      out.push({ code: "overlap", severity: "error", text: `"${last.title}" overlaps "${b.title}"`, ref: b.ref ?? last.ref, ...(isPlaced(b) || isPlaced(last) ? { placed: true } : {}) });
    }
    if (ms(b.end) > ms(last.end)) last = b;
  }
  return out;
}

function findPastDeadline(result: PlaceResult, input: PlaceInput): Violation[] {
  const deadlines = new Map<string, number>();
  for (const p of input.projects) if (p.deadline) deadlines.set(p.ref, instant(input, p.deadline, true));
  for (const t of input.tasks) deadlines.set(t.ref, instant(input, t.deadline, true));
  const out: Violation[] = [];
  for (const b of result.blocks) {
    const deadline = b.ref === undefined ? undefined : deadlines.get(b.ref);
    if (b.category === "task" && deadline !== undefined && ms(b.end) > deadline) {
      out.push({ code: "task-past-deadline", severity: "error", text: `"${b.title}" ends after its deadline`, ref: b.ref });
    }
  }
  return out;
}

function findMissingRoutines(result: PlaceResult, input: PlaceInput): Violation[] {
  const tz = tzOf(input);
  const winStart = instant(input, input.window.start);
  const winEnd = instant(input, input.window.end);
  const from = Math.max(winStart, instant(input, input.now));
  const out: Violation[] = [];
  for (const r of input.routines) {
    if (r.perWeek) continue; // which days it lands on is the engine's choice
    for (const date of localDays(winStart, winEnd, tz)) {
      const [ws, we] = routineWindow(r, date, tz);
      if (ws < from || we > winEnd) continue; // only windows fully inside the planned span are required
      let got = 0;
      for (const b of result.blocks) {
        if (b.category !== "routine" || b.ref !== r.ref) continue;
        got += Math.max(0, Math.min(ms(b.end), we) - Math.max(ms(b.start), ws));
      }
      if (got < r.minMin * MIN) {
        out.push({ code: "routine-missing", severity: "warning", text: `${r.title} is missing or too short on ${date}`, ref: r.ref, date });
      }
    }
  }
  return out;
}

function findTasksWithoutFree(result: PlaceResult, input: PlaceInput): Violation[] {
  const frozen = new Set(input.frozen.map((f) => `${f.ref}|${ms(f.start)}|${ms(f.end)}`));
  const freeStarts = new Set(result.blocks.filter((b) => b.category === "free").map((b) => ms(b.start)));
  const out: Violation[] = [];
  for (const b of result.blocks) {
    if (b.category !== "task" || frozen.has(`${b.ref}|${ms(b.start)}|${ms(b.end)}`)) continue;
    if (!freeStarts.has(ms(b.end))) {
      out.push({ code: "no-free-after-task", severity: "error", text: `"${b.title}" has no free block right after it`, ref: b.ref });
    }
  }
  return out;
}

function findLowFreeDays(result: PlaceResult, input: PlaceInput): Violation[] {
  const tz = tzOf(input);
  const floor = input.profile.freeFloorMin ?? input.config?.floorMin ?? DEFAULT_FLOOR_MIN;
  const start = instant(input, input.window.start);
  const end = instant(input, input.window.end);
  const from = Math.max(start, instant(input, input.now));
  return lowFreeDays(result.blocks, localDays(start, end, tz), tz, floor, from, end).map(({ date, free }) => ({
    code: "below-free-floor" as const, severity: "warning" as const, text: `${date}: ${free} min of free time, floor is ${floor}`, date,
  }));
}

/** Hard-rule check of a placement: overlaps, deadlines, routines, free-after-task, plus the free-time floor. */
export function validate(result: PlaceResult, input: PlaceInput): Violation[] {
  return [
    ...findOverlaps(result.blocks, input),
    ...findPastDeadline(result, input),
    ...findMissingRoutines(result, input),
    ...findTasksWithoutFree(result, input),
    ...findLowFreeDays(result, input),
  ];
}
