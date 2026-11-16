import { addDays, localDate, parseInstant, subtract, zonedToUtc } from "../slots";
import type { Interval } from "../slots";
import {
  DAY, LEVELS, MIN,
  dayBounds, freeAfterMin, freeMinutesOn, instant, isTaskProject, localDays, lowFreeDays, projectFactor, routineWindow, sortCuts, splitChunks,
  tzOf, weekFraction,
} from "./overflow";
import type { Level } from "./overflow";
import { placementConfig } from "./config";
import { keyOf, mergeTaskBlocks } from "./merge";
import type {
  BlockKey, Cut, PlaceInput, PlaceResult, PlaceWarning, PlacedBlock, Routine, SessionCategory,
} from "./types";

type Ctx = { input: PlaceInput; tz: string; now: number; start: number; end: number; from: number; days: string[] };
type Board = { busy: Interval[]; blocks: PlacedBlock[] };
type Timed = { title: string; location?: string; s: number; e: number };
type Base = { board: Board; warnings: PlaceWarning[]; softAsk: string[]; softPlaced: string[] };
type Job = { ref: string; title: string; deadline: number; deadlineIso: string; est: number; priority: number; rank: number; area?: string; maintenance?: boolean };
type Missed = { job: Job; minutes: number };
type Run = { board: Board; warnings: PlaceWarning[]; routineMin: Record<string, number>; missed: Missed[]; freeCut: number; projects: ProjectShort };
type Pred = (start: number) => boolean;

const STEP = 5 * MIN;
const cfg = (i: PlaceInput) => placementConfig(i.config);
const maxFree = (c: Ctx) => cfg(c.input).maxFreeMin * MIN;
const ceil5 = (t: number) => Math.ceil(t / STEP) * STEP;
const iso = (t: number) => new Date(t).toISOString();
const overlaps = (a: Interval, b: Interval) => a[0] < b[1] && b[0] < a[1];

function makeCtx(input: PlaceInput): Ctx {
  const tz = tzOf(input);
  const start = instant(input, input.window.start);
  const end = instant(input, input.window.end);
  const now = instant(input, input.now);
  return { input, tz, now, start, end, from: Math.max(start, now), days: localDays(start, end, tz) };
}

const at = (ctx: Ctx, date: string, time: string) => zonedToUtc(date, time, ctx.tz);

function addBlock(board: Board, category: SessionCategory, title: string, s: number, e: number, ref?: string, label?: string) {
  const block: PlacedBlock = { category, title, start: iso(s), end: iso(e) };
  if (ref !== undefined) block.ref = ref;
  if (label !== undefined) block.label = label;
  board.blocks.push(block);
  board.busy.push([s, e]);
}

/** The night bound as busy intervals (not blocks), for every night touching the window. */
function nightBusy(ctx: Ctx): Interval[] {
  const n = ctx.input.night;
  if (!n || ctx.days.length === 0) return [];
  return [addDays(ctx.days[0], -1), ...ctx.days].map((d) => routineWindow({ ref: "night", kind: "sleep", title: "", windowStart: n.start, windowEnd: n.end, minMin: 0 }, d, ctx.tz));
}

function freeIn(busy: Interval[], from: number, to: number): Interval[] {
  if (!(to > from)) return [];
  return subtract([[from, to]], busy).filter(([s, e]) => e > s);
}

// 1-2. Frozen, fixed and soft commitments, with travel buffers.

function buildBase(ctx: Ctx): Base {
  const { input } = ctx;
  const board: Board = { busy: nightBusy(ctx), blocks: [] };
  const warnings: PlaceWarning[] = [];
  const softAsk: string[] = [];
  const softPlaced: string[] = [];
  const raw: Interval[] = [];
  const timed: Timed[] = [];
  const frozenRefs = new Set(input.frozen.map((f) => f.ref));
  const fixedLoc = new Map(input.fixed.map((f) => [f.ref, f.location]));
  const parse = (v: string) => parseInstant(v, ctx.tz);
  const inWindow = (s: number, e: number) => e > ctx.start && s < ctx.end;

  for (const f of input.frozen) {
    const s = parse(f.start);
    const e = parse(f.end);
    if (!inWindow(s, e)) continue;
    addBlock(board, f.category, f.title, s, e, f.ref);
    raw.push([s, e]);
    timed.push({ title: f.title, location: f.location ?? fixedLoc.get(f.ref), s, e });
  }
  for (const f of input.fixed) {
    const s = parse(f.start);
    const e = parse(f.end);
    if (!inWindow(s, e)) continue;
    if (frozenRefs.has(f.ref)) continue;
    addBlock(board, "fixed", f.title, s, e, f.ref);
    raw.push([s, e]);
    timed.push({ title: f.title, location: f.location, s, e });
  }
  const softs = input.soft
    .map((x) => ({ x, s: parse(x.start), e: parse(x.end) }))
    .filter(({ x, s, e }) => !frozenRefs.has(x.ref) && inWindow(s, e))
    .sort((a, b) => a.s - b.s);
  for (const { x, s, e } of softs) {
    if (raw.some((r) => overlaps(r, [s, e]))) {
      warnings.push({ code: "soft-collision", text: `"${x.title}" collides with another commitment and was not placed`, date: localDate(s, ctx.tz) });
      softAsk.push(x.ref);
      continue;
    }
    addBlock(board, "soft", x.title, s, e, x.ref);
    raw.push([s, e]);
    timed.push({ title: x.title, location: x.location, s, e });
    softPlaced.push(x.ref);
  }
  addMargins(ctx, board, timed, warnings);
  return { board, warnings, softAsk, softPlaced };
}

/** Keep flexible items away from fixed/soft ones: 15 min between different places, else bufferMin. */
function addMargins(ctx: Ctx, board: Board, items: Timed[], warnings: PlaceWarning[]) {
  const buffer = ctx.input.bufferMin;
  const travel = cfg(ctx.input).travelMin;
  const sorted = [...items].sort((a, b) => a.s - b.s);
  const differentPlaces = (a: Timed, b: Timed) => Boolean(a.location && b.location && a.location !== b.location);
  const gapNeeded = (a: Timed, b: Timed) => (differentPlaces(a, b) ? travel : buffer);
  sorted.forEach((item, i) => {
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    const before = prev ? gapNeeded(prev, item) : buffer;
    const after = next ? gapNeeded(item, next) : buffer;
    board.busy.push([item.s - before * MIN, item.e + after * MIN]);
    if (next && differentPlaces(item, next) && next.s - item.e < travel * MIN) {
      warnings.push({
        code: "travel-buffer",
        text: `Less than ${travel} min to get from "${item.title}" to "${next.title}"`,
        date: localDate(item.e, ctx.tz),
      });
    }
  });
}

// 3. Sleep and routines.

function routineDates(ctx: Ctx, r: Routine): string[] {
  if (ctx.days.length === 0) return [];
  const all = [addDays(ctx.days[0], -1), ...ctx.days]; // the night before day 1 reaches into it
  if (!r.perWeek) return all;
  const keep = new Set<string>();
  for (let week = 0; week * 7 < ctx.days.length; week++) {
    for (let j = 0; j < r.perWeek; j++) {
      const day = ctx.days[week * 7 + Math.floor((j * 7) / r.perWeek)];
      if (day) keep.add(day);
    }
  }
  return all.filter((d) => keep.has(d));
}

/** One contiguous slot if any is long enough (start nearest `prefer`, else earliest), otherwise several pieces. */
function pickPieces(free: Interval[], minMin: number, targetMin: number, prefer?: number, nearFirst = false): Interval[] {
  const fits = free.filter(([s, e]) => e - s >= minMin * MIN);
  if (fits.length) {
    let best: Interval = [0, 0];
    let bestKey = [Infinity, Infinity];
    for (const [s, e] of fits) {
      const len = Math.min(targetMin * MIN, e - s);
      const start = prefer === undefined ? s : Math.min(Math.max(prefer, s), e - len);
      // nearFirst (meals): a slightly shorter slot near the preferred time beats a full one hours away; each minute short costs 2 min of distance.
      const k = nearFirst && prefer !== undefined
        ? [0, Math.abs(start - prefer) + 2 * (targetMin * MIN - len)]
        : [len < targetMin * MIN ? 1 : 0, prefer === undefined ? 0 : Math.abs(start - prefer)];
      if (k[0] < bestKey[0] || (k[0] === bestKey[0] && k[1] < bestKey[1])) { bestKey = k; best = [start, start + len]; }
    }
    return [best];
  }
  const pieces: Interval[] = [];
  let got = 0;
  for (const [s, e] of free) {
    if (got >= targetMin * MIN) break;
    const len = Math.min(e - s, targetMin * MIN - got);
    pieces.push([s, s + len]);
    got += len;
  }
  return pieces;
}

const MEAL_ORDER = ["breakfast", "lunch", "dinner"];
/** 0, 1, 2 for breakfast, lunch, dinner meal routines; undefined for anything else. */
function mealRank(r: Routine): number | undefined {
  if (r.kind !== "meal") return undefined;
  const i = MEAL_ORDER.findIndex((m) => r.ref === `routine:${m}` || r.title.toLowerCase() === m);
  return i < 0 ? undefined : i;
}

/** [lo, hi) narrowed so a meal of `rank` on `date` starts `gap` after any earlier meal ends and ends `gap` before any later one starts. */
function mealBounds(ctx: Ctx, board: Board, date: string, rank: number, gap: number, lo: number, hi: number): Interval {
  const meals = new Map(ctx.input.routines.map((r) => [r.ref, mealRank(r)]));
  let a = lo;
  let b = hi;
  for (const blk of board.blocks) {
    const k = blk.ref ? meals.get(blk.ref) : undefined;
    if (k === undefined || k === rank) continue;
    const s = Date.parse(blk.start);
    const e = Date.parse(blk.end);
    if (localDate(s, ctx.tz) !== date) continue;
    if (k < rank) a = Math.max(a, e + gap);
    else b = Math.min(b, s - gap);
  }
  return [a, b];
}

function placeRoutines(ctx: Ctx, board: Board, level: Level, warnings: PlaceWarning[]): Record<string, number> {
  const placed: Record<string, number> = {};
  const ordered = [...ctx.input.routines].sort((a, b) => Number(b.kind === "sleep") - Number(a.kind === "sleep"));
  for (const r of ordered) {
    placed[r.ref] = 0;
    for (const date of routineDates(ctx, r)) {
      const [ws, we] = routineWindow(r, date, ctx.tz);
      const lo = Math.max(ws, ctx.from);
      const hi = Math.min(we, ctx.end);
      if (hi <= lo) continue;
      const have = frozenOverlapMin(ctx, r.ref, "routine", ws, we); // frozen blocks count toward the day
      const minMin = Math.max(0, r.minMin - have);
      const fullTarget = r.targetMin ?? (r.kind === "sleep" ? Math.floor((we - ws) / MIN) : r.minMin);
      const target = Math.max(0, (level >= 2 ? r.minMin : Math.max(r.minMin, fullTarget)) - have);
      if (target === 0) continue;
      const prefer = r.prefer ? at(ctx, date, r.prefer) : undefined;
      const rank = mealRank(r);
      let pieces: Interval[] = [];
      if (rank !== undefined) {
        // Meals keep their order (breakfast, lunch, dinner) and a gap between them; relax the gap, then the order, only if nothing fits.
        const gap = cfg(ctx.input).mealGapMin * MIN;
        for (const g of [gap, 0]) {
          const [mlo, mhi] = mealBounds(ctx, board, date, rank, g, lo, hi);
          const free = freeIn(board.busy, mlo, mhi);
          if (free.some(([s, e]) => e - s >= minMin * MIN)) { pieces = pickPieces(free, minMin, target, prefer, true); break; }
        }
        if (!pieces.length) pieces = pickPieces(freeIn(board.busy, lo, hi), minMin, target, prefer, true);
      } else {
        pieces = pickPieces(freeIn(board.busy, lo, hi), minMin, target, prefer);
      }
      let got = 0;
      for (const [s, e] of pieces) {
        addBlock(board, "routine", r.title, s, e, r.ref);
        got += e - s;
      }
      placed[r.ref] += got / MIN;
      if (got < minMin * MIN && lo === ws && hi === we) {
        warnings.push({ code: "routine-short", text: `${r.title} on ${date} got ${got / MIN + have} of ${r.minMin} min`, date, ref: r.ref });
      }
    }
  }
  warnMealGaps(ctx, board, warnings);
  return placed;
}

/** Local "h:mm am/pm" for an instant on `date`. */
function clock(ctx: Ctx, date: string, t: number): string {
  const m = Math.round((t - at(ctx, date, "00:00")) / MIN);
  const h = Math.floor(m / 60) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

/**
 * A "meal-gap" warning for each day where consecutive meals (breakfast, lunch, dinner) are more than longMealGapMin apart
 * and a fixed or soft commitment of 2 h or more fills the gap, naming it so the user can pack food for it. Placement is unchanged: meals never overlap
 * fixed items, so the honest fix is to say so.
 */
function warnMealGaps(ctx: Ctx, board: Board, warnings: PlaceWarning[]) {
  const limit = cfg(ctx.input).longMealGapMin * MIN;
  const meals = new Map(ctx.input.routines.map((r) => [r.ref, mealRank(r)]));
  const byDay = new Map<string, { s: number; e: number; title: string }[]>();
  for (const b of board.blocks) {
    if (b.category !== "routine" || !b.ref || meals.get(b.ref) === undefined) continue;
    const s = Date.parse(b.start);
    const d = localDate(s, ctx.tz);
    byDay.set(d, [...(byDay.get(d) ?? []), { s, e: Date.parse(b.end), title: b.title }]);
  }
  for (const [date, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => a.s - b.s);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const next = list[i];
      if (next.s - prev.e <= limit) continue;
      let blocker: PlacedBlock | undefined;
      let longest = 0;
      for (const b of board.blocks) {
        if (b.category !== "fixed" && b.category !== "soft") continue;
        const len = Math.min(Date.parse(b.end), next.s) - Math.max(Date.parse(b.start), prev.e);
        if (len > longest) { longest = len; blocker = b; }
      }
      // Only a commitment of 2 h or more inside the gap counts: an open afternoon between lunch and dinner is the user's to snack in.
      if (!blocker || longest < 120 * MIN) continue;
      const why = ` because "${blocker.title}" fills the middle of the day`;
      warnings.push({
        code: "meal-gap",
        text: `${date}: ${Math.round((next.s - prev.e) / 3600000 * 10) / 10} h between ${prev.title.toLowerCase()} (ends ${clock(ctx, date, prev.e)}) and ${next.title.toLowerCase()} (${clock(ctx, date, next.s)})${why}; pack a meal or snack to eat during it`,
        date,
      });
    }
  }
}

// 4. Tasks, earliest deadline first.

/** Minutes of frozen blocks for `ref` (of one category) that overlap [from, to). */
function frozenOverlapMin(ctx: Ctx, ref: string, category: SessionCategory, from: number, to: number): number {
  let total = 0;
  for (const f of ctx.input.frozen) {
    if (f.ref !== ref || f.category !== category) continue;
    const s = Math.max(instant(ctx.input, f.start), from);
    const e = Math.min(instant(ctx.input, f.end), to);
    if (e > s) total += (e - s) / MIN;
  }
  return total;
}

function buildJobs(ctx: Ctx): Job[] {
  const { input } = ctx;
  const rank = (ref: string, area?: string) => input.priorityRank[ref] ?? (area ? input.priorityRank[area] : undefined) ?? 1e9;
  const frozenMin = (ref: string) =>
    input.frozen
      .filter((f) => f.category === "task")
      .reduce((s, f) => s + (f.credits ? f.credits.filter((c) => c.ref === ref).reduce((n, c) => n + c.minutes, 0) : f.ref === ref ? (instant(input, f.end) - instant(input, f.start)) / MIN : 0), 0);
  const jobs: Job[] = [];
  for (const t of input.tasks) {
    const est = Math.round(t.estimateMin * (input.estimateRatios[t.kind ?? ""] ?? 1)) - frozenMin(t.ref);
    jobs.push({
      ref: t.ref, title: t.title, deadline: parseInstant(t.deadline, ctx.tz, true), deadlineIso: t.deadline,
      est, priority: t.priority, rank: rank(t.ref, t.area), area: t.area, maintenance: t.maintenance,
    });
  }
  for (const p of input.projects) {
    if (!p.deadline || !isTaskProject(p, ctx.now, ctx.tz)) continue;
    const est = Math.round((p.weeklyMinMin ?? cfg(ctx.input).weeklyMin) * 2 * weekFraction(ctx.days.length)) - frozenMin(p.ref);
    jobs.push({
      ref: p.ref, title: p.title, deadline: parseInstant(p.deadline, ctx.tz, true), deadlineIso: p.deadline,
      est, priority: 3, rank: rank(p.ref, p.area), area: p.area,
    });
  }
  return jobs
    .filter((j) => j.est > 0)
    .sort((a, b) => a.deadline - b.deadline || b.priority - a.priority || a.rank - b.rank || a.title.localeCompare(b.title) || a.ref.localeCompare(b.ref));
}

function inPeriod(ctx: Ctx, date: string, kinds: string[]): boolean {
  return ctx.input.periods.some((p) => kinds.includes(p.kind) && p.start <= date && date <= p.end);
}

function inBestHours(ctx: Ctx, t: number): boolean {
  const date = localDate(t, ctx.tz);
  const { start, end } = ctx.input.profile.bestHours;
  return t >= at(ctx, date, start) && t < at(ctx, date, end);
}

/** Start times worth trying inside a free interval: its start, plus each day's midnight and best-hours edges. */
function candidates(ctx: Ctx, s: number, e: number): number[] {
  const { start, end } = ctx.input.profile.bestHours;
  const out = [ceil5(s)];
  for (let d = localDate(s, ctx.tz); d <= localDate(e, ctx.tz); d = addDays(d, 1)) {
    for (const time of ["00:00", start, end]) {
      const c = ceil5(at(ctx, d, time));
      if (c > s && c < e) out.push(c);
    }
  }
  return out.sort((a, b) => a - b);
}

type Fit = { from: number; limit: number; len: number; tail: number; ok: Pred };

/** Earliest start where `len` (plus a `tail` that must also be free) fits, the item ends by `limit` and ok(start). */
function firstFit(ctx: Ctx, busy: Interval[], fit: Fit): number | undefined {
  for (const [s, e] of freeIn(busy, fit.from, ctx.end)) {
    for (const c of candidates(ctx, s, e)) {
      if (c + fit.len > fit.limit) break;
      if (c + fit.len + fit.tail <= e && fit.ok(c)) return c;
    }
  }
  return undefined;
}

function taskPreds(ctx: Ctx, job: Job): Pred[] {
  const schoolOk: Pred = (c) => {
    const date = localDate(c, ctx.tz);
    if (job.area !== "school" || !inPeriod(ctx, date, ["holiday", "break"])) return true;
    return job.deadline - at(ctx, date, "00:00") <= 2 * DAY; // due soon: still allowed on a day off
  };
  if (job.maintenance) return [(c) => schoolOk(c) && !inBestHours(ctx, c), schoolOk];
  if (job.priority >= 2) return [(c) => schoolOk(c) && inBestHours(ctx, c), schoolOk];
  return [schoolOk];
}

/** Would adding busy [s, e) leave every local day it touches at or above the floor? Recovery tails count as free time. */
function floorOk(ctx: Ctx, board: Board, s: number, e: number, tails: boolean): boolean {
  const floor = ctx.input.profile.freeFloorMin ?? cfg(ctx.input).floorMin;
  const busy: Interval[] = [...board.busy, [s, e]];
  for (const date of localDays(s, e, ctx.tz)) {
    const [ds, de] = dayBounds(date, ctx.tz);
    const lo = Math.max(ds, ctx.from);
    const hi = Math.min(de, ctx.end);
    let free = freeIn(busy, lo, hi).reduce((t, [a, b]) => t + (b - a), 0) / MIN;
    free += freeMinutesOn(tails ? board.blocks : board.blocks.filter((b) => b.label !== "recovery"), date, ctx.tz, lo, hi);
    if (free < floor) return false;
  }
  return true;
}

/**
 * Starts right after a placed (not frozen) task chunk of the same homework/task key, at the end of its recovery tail,
 * where the merged run would stay within mergedMaxMin. A short chunk placed there joins that block instead of
 * standing alone as a sliver.
 */
function joinStarts(ctx: Ctx, board: Board, job: Job, len: number): number[] {
  const key = keyOf(ctx.input, job.ref);
  const frozen = new Set(ctx.input.frozen.map((f) => `${f.ref}|${instant(ctx.input, f.start)}|${instant(ctx.input, f.end)}`));
  const t = (iso: string) => Date.parse(iso);
  const tasks = board.blocks.filter((b) => b.category === "task" && !frozen.has(`${b.ref}|${t(b.start)}|${t(b.end)}`));
  const byEnd = new Map<number, PlacedBlock>();
  for (const b of tasks) byEnd.set(t(b.end), b);
  const tails = new Map<number, PlacedBlock>();
  for (const b of board.blocks) if (b.category === "free" && b.label === "recovery") tails.set(t(b.start), b);
  const max = cfg(ctx.input).mergedMaxMin;
  const out: number[] = [];
  for (const b of tasks) {
    if (keyOf(ctx.input, b.ref) !== key) continue;
    const tail = tails.get(t(b.end));
    const start = tail ? t(tail.end) : t(b.end);
    if (localDate(start, ctx.tz) !== localDate(t(b.start), ctx.tz)) continue;
    // Length of the run of chunks ending at b (each joined to the previous one through its tail).
    let run = 0;
    for (let cur: PlacedBlock | undefined = b; cur; ) {
      run += (t(cur.end) - t(cur.start)) / MIN;
      const prevTail = [...tails.values()].find((x) => t(x.end) === t(cur!.start));
      const prev: PlacedBlock | undefined = byEnd.get(prevTail ? t(prevTail.start) : t(cur.start));
      cur = prev && prev !== cur && keyOf(ctx.input, prev.ref) === key ? prev : undefined;
    }
    if (run + len <= max) out.push(start);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function findTaskSlot(ctx: Ctx, board: Board, job: Job, len: number, tail: number, guarded: boolean): number | undefined {
  const dl = localDate(job.deadline, ctx.tz);
  const wall = new Intl.DateTimeFormat("en-GB", { timeZone: ctx.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(job.deadline));
  const dayBefore = zonedToUtc(addDays(dl, -1), wall, ctx.tz);
  const joins = len < cfg(ctx.input).chunkMin ? joinStarts(ctx, board, job, len) : [];
  for (const limit of [dayBefore, job.deadline]) {
    for (const ok of taskPreds(ctx, job)) {
      const guard: Pred = (c) => ok(c) && (!guarded || floorOk(ctx, board, c, c + (len + tail) * MIN, true));
      // A short chunk first tries to join a same-kind block, so homework does not end up in slivers.
      const free = (c: number) => freeIn(board.busy, c, c + (len + tail) * MIN).some(([s, e]) => s === c && e === c + (len + tail) * MIN);
      const joined = joins.find((c) => c >= ctx.from && c + len * MIN <= limit && free(c) && guard(c));
      if (joined !== undefined) return joined;
      const slot = firstFit(ctx, board.busy, { from: ctx.from, limit, len: len * MIN, tail: tail * MIN, ok: guard });
      if (slot !== undefined) return slot;
    }
  }
  return undefined;
}

/** Level 0 gives full tails, from level 1 tails are cut to 10 min. A chunk is never placed if a day it touches would fall under the free floor. */
function placeJobs(ctx: Ctx, board: Board, jobs: Job[], level: Level): { missed: Missed[]; freeCut: number } {
  const missed: Missed[] = [];
  let freeCut = 0;
  for (const job of jobs) {
    let short = 0;
    for (const len of splitChunks(job.est, cfg(ctx.input).chunkMax)) {
      const full = freeAfterMin(len, cfg(ctx.input).freeMin);
      const tail = level >= 1 ? cfg(ctx.input).freeMin : full;
      const slot = findTaskSlot(ctx, board, job, len, tail, true);
      if (slot === undefined) {
        short += len;
        continue;
      }
      addBlock(board, "task", job.title, slot, slot + len * MIN, job.ref);
      addBlock(board, "free", "Free time", slot + len * MIN, slot + (len + tail) * MIN, undefined, "recovery");
      freeCut += full - tail;
    }
    if (short > 0) missed.push({ job, minutes: short });
  }
  return { missed, freeCut };
}

// 5. Projects: a base (the weekly minimum) for every project first, then the deadline extra. What does not fit is cut.

type ProjectShort = { base: Record<string, number>; extra: Record<string, number> };

function placeProjects(ctx: Ctx, board: Board): ProjectShort {
  const short: ProjectShort = { base: {}, extra: {} };
  const projects = ctx.input.projects
    .filter((p) => !isTaskProject(p, ctx.now, ctx.tz))
    .sort((a, b) => (a.deadline ?? "9").localeCompare(b.deadline ?? "9") || a.ref.localeCompare(b.ref));
  const used = new Map<string, Set<string>>();
  for (const part of ["base", "extra"] as const) {
    for (const p of projects) {
      const weekly = p.weeklyMinMin ?? cfg(ctx.input).weeklyMin;
      short[part][p.ref] = 0;
      for (let w = 0; w * 7 < ctx.days.length; w++) {
        const days = ctx.days.slice(w * 7, w * 7 + 7);
        const to = Math.min(at(ctx, addDays(days[0], 7), "00:00"), ctx.end);
        if (to <= ctx.from) continue;
        const open = days.filter((d) => !inPeriod(ctx, d, ["finals"]));
        const fraction = weekFraction(ctx.days.length) * (ctx.days.length < 7 ? 1 : days.length / ctx.days.length);
        const scale = (fraction * open.length) / days.length;
        const baseNeed = Math.ceil((weekly * scale) / 5) * 5;
        const totalNeed = Math.ceil((weekly * projectFactor(p, ctx.now, ctx.tz) * scale) / 5) * 5;
        const credit = Math.ceil(frozenOverlapMin(ctx, p.ref, "project", at(ctx, days[0], "00:00"), to) / 5) * 5;
        const need = Math.max(0, part === "base" ? baseNeed - credit : totalNeed - Math.max(baseNeed, credit));
        const key = `${p.ref}:${w}`;
        const spread = used.get(key) ?? new Set<string>();
        used.set(key, spread);
        for (const len of splitChunks(need, cfg(ctx.input).chunkMax)) {
          const fit = { from: Math.max(ctx.from, at(ctx, days[0], "00:00")), limit: to, len: len * MIN, tail: 0 };
          const notFinals: Pred = (c) => !inPeriod(ctx, localDate(c, ctx.tz), ["finals"]) && floorOk(ctx, board, c, c + len * MIN, false);
          const slot =
            firstFit(ctx, board.busy, { ...fit, ok: (c) => notFinals(c) && !spread.has(localDate(c, ctx.tz)) }) ??
            firstFit(ctx, board.busy, { ...fit, ok: notFinals });
          if (slot === undefined) {
            short[part][p.ref] += len;
            continue;
          }
          addBlock(board, "project", p.title, slot, slot + len * MIN, p.ref);
          spread.add(localDate(slot, ctx.tz));
        }
      }
    }
  }
  return short;
}

function runLevel(ctx: Ctx, base: Base, jobs: Job[], level: Level): Run {
  const board: Board = { busy: [...base.board.busy], blocks: [...base.board.blocks] };
  const warnings: PlaceWarning[] = [];
  const routineMin = placeRoutines(ctx, board, level, warnings);
  const tasks = placeJobs(ctx, board, jobs, level);
  return { board, warnings, routineMin, ...tasks, projects: placeProjects(ctx, board) };
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((t, v) => t + v, 0);
const missedMin = (r: Run) => r.missed.reduce((t, m) => t + m.minutes, 0);
const shortN = (r: Run) => r.warnings.filter((w) => w.code === "routine-short").length;
/** The extra only ranks levels 0 and 1; a level-2 run never wins by improving it (the routine cut is not made for the extra). */
const key = (r: Run, level: Level) => [missedMin(r), shortN(r), sum(r.projects.base), level < 2 ? sum(r.projects.extra) : 0];
const worse = (a: number[], b: number[]) => a.find((v, i) => v !== b[i])! > b.find((v, i) => v !== a[i])!;
/** Another level only helps if tasks or bases miss; the extra alone may escalate to level 1 (free cut) but never to the routine cut. */
const needsMore = (r: Run, level: Level, canShrink: boolean) => missedMin(r) > 0 || (level < 2 && canShrink && shortN(r) > 0) || sum(r.projects.base) > 0 || (level < 1 && sum(r.projects.extra) > 0);

// 6. Remaining free time.

function fillFree(ctx: Ctx, board: Board) {
  for (const [s, e] of freeIn(board.busy, ctx.from, ctx.end)) {
    for (let cur = s; cur < e; ) {
      const date = localDate(cur, ctx.tz);
      const next = Math.min(e, at(ctx, addDays(date, 1), "00:00"));
      // Split long stretches evenly so no free block is longer than 4 h.
      const parts = Math.ceil((next - cur) / maxFree(ctx));
      for (let i = 0, from = cur; i < parts; i++) {
        const to = i === parts - 1 ? next : Math.round((cur + ((next - cur) * (i + 1)) / parts) / STEP) * STEP;
        if (to - from >= STEP) addBlock(board, "free", "Free time", from, to, undefined, from >= at(ctx, date, "17:00") ? "social" : "wellbeing");
        from = to;
      }
      cur = next;
    }
  }
}

/** Free blocks for every gap of 5 min or more the blocks leave (such as the margins around fixed items), so the plan has no unlabelled time. */
export function fillGaps(input: PlaceInput, blocks: PlacedBlock[]): PlacedBlock[] {
  const ctx = makeCtx(input);
  const board: Board = { busy: [...nightBusy(ctx), ...blocks.map((b): Interval => [Date.parse(b.start), Date.parse(b.end)])], blocks: [] };
  fillFree(ctx, board);
  return board.blocks;
}

/** Merge free blocks that touch into one, unless the result would be longer than 4 h (a task's recovery tail takes all the free time after it; short gaps thus join the free block next to them). */
function mergeFree(blocks: PlacedBlock[], max: number): PlacedBlock[] {
  const out: PlacedBlock[] = [];
  for (const b of [...blocks].sort((x, y) => Date.parse(x.start) - Date.parse(y.start))) {
    const last = out[out.length - 1];
    if (last && last.category === "free" && b.category === "free" && last.end === b.start && (last.label === "recovery" || Date.parse(b.end) - Date.parse(last.start) <= max)) out[out.length - 1] = { ...last, end: b.end };
    else out.push(b);
  }
  return out;
}

/** Free blocks for gaps under 15 min that touch a free block, so mergeFree joins them to it. */
function absorbableGaps(ctx: Ctx, blocks: PlacedBlock[]): PlacedBlock[] {
  const iv = (b: PlacedBlock): Interval => [Date.parse(b.start), Date.parse(b.end)];
  const frees = blocks.filter((b) => b.category === "free").map(iv);
  const out: PlacedBlock[] = [];
  // A gap next to an item with a known location is a travel buffer: it stays empty.
  const located = ctx.input.fixed.filter((f) => f.location).map((f) => [instant(ctx.input, f.start), instant(ctx.input, f.end)]);
  for (const [s, e] of freeIn(blocks.map(iv), ctx.from, ctx.end)) {
    if (e - s >= 15 * MIN || e - s < STEP || !frees.some(([fs, fe]) => fe === s || fs === e) || located.some(([ls, le]) => le === s || ls === e)) continue;
    out.push({ category: "free", title: "Free time", start: iso(s), end: iso(e), label: s >= at(ctx, localDate(s, ctx.tz), "17:00") ? "social" : "wellbeing" });
  }
  return out;
}

function floorWarnings(ctx: Ctx, blocks: PlacedBlock[]): PlaceWarning[] {
  const floor = ctx.input.profile.freeFloorMin ?? cfg(ctx.input).floorMin;
  return lowFreeDays(blocks, ctx.days, ctx.tz, floor, ctx.from, ctx.end)
    .map(({ date, free }) => ({ code: "below-free-floor", text: `${date}: ${free} min of free time, below the ${floor} min floor`, date }));
}

const ROUTINE_KEY: Record<string, BlockKey> = { sleep: "sleep", meal: "meal", shower: "shower", workout: "exercise" };

/** Every block gets a blockKey; merged task blocks keep the homework/task key they already carry. */
function withBlockKeys(ctx: Ctx, blocks: PlacedBlock[]): PlacedBlock[] {
  const routines = new Map(ctx.input.routines.map((r) => [r.ref, r]));
  const owner = new Map(ctx.input.frozen.filter((f) => f.goalId).map((f) => [f.ref, f.goalId as string]));
  const key = (b: PlacedBlock): BlockKey => {
    if (b.blockKey) return b.blockKey;
    const r = b.ref ? routines.get(b.ref) : undefined;
    if (b.category === "routine") {
      if (r?.kind === "work") return `job:${b.ref!.slice(5)}`;
      return (r && ROUTINE_KEY[r.kind]) || "routine";
    }
    if (b.category === "fixed" && b.ref?.startsWith("goal:")) return `job:${b.ref.slice(5)}`;
    if (b.category === "fixed" && b.ref?.startsWith("shift:")) return `job:${b.ref.split(":")[1]}`;
    if (b.category === "fixed" && b.ref && owner.has(b.ref)) return `job:${owner.get(b.ref)}`;
    if (b.category === "task") return "task";
    if (b.category === "project") return "project";
    if (b.category === "free") return "free";
    return "soft";
  };
  return blocks.map((b) => ({ ...b, blockKey: key(b) }));
}

/** Place everything in spec order. Pure and deterministic; the validator checks the result. */
export function place(input: PlaceInput): PlaceResult {
  const ctx = makeCtx(input);
  const base = buildBase(ctx);
  const jobs = buildJobs(ctx);

  const canShrink = ctx.input.routines.some((r) => r.kind === "sleep" || (r.targetMin ?? r.minMin) > r.minMin); // level 2 only helps a routine that can shrink
  const runs: Run[] = [];
  for (const level of LEVELS) {
    runs.push(runLevel(ctx, base, jobs, level));
    if (!needsMore(runs[runs.length - 1], level, canShrink)) break;
  }
  const first = runs[0];
  const run = runs.reduce((best, r, i) => (worse(key(best.r, best.i as Level), key(r, i as Level)) ? { r, i } : best), { r: runs[0], i: 0 }).r;

  const cuts: Cut[] = [{ stage: "free", minutes: run.freeCut }];
  for (const [ref, min] of Object.entries(first.routineMin)) cuts.push({ stage: "routine", ref, minutes: min - run.routineMin[ref] });
  const projectWarnings: PlaceWarning[] = [];
  const titleOf = (ref: string) => ctx.input.projects.find((p) => p.ref === ref)?.title ?? ref;
  for (const ref of Object.keys(run.projects.base)) {
    const base = run.projects.base[ref];
    const extra = run.projects.extra[ref];
    if (base > 0) projectWarnings.push({ code: "project-below-minimum", text: `"${titleOf(ref)}" is below its weekly minimum by ${base} min` });
    if (extra > 0) projectWarnings.push({ code: "project-short", text: `"${titleOf(ref)}" lost ${extra} min of its deadline extra` });
    if (base + extra > 0) cuts.push({ stage: "project", ref, minutes: base + extra });
  }

  const atRisk = run.missed.map((m) => ({ ref: m.job.ref, deadline: m.job.deadlineIso }));
  const warnings = [...base.warnings, ...run.warnings, ...projectWarnings];
  for (const m of run.missed) {
    warnings.push({
      code: "deadline-at-risk",
      text: `Deadline at risk: "${m.job.title}" is ${m.minutes} min short of fitting before ${m.job.deadlineIso}`,
      date: localDate(m.job.deadline, ctx.tz),
    });
  }

  const merged = mergeTaskBlocks(run.board.blocks, input, ctx.tz, run.board.busy);
  run.board.blocks = merged.blocks;
  run.board.busy = merged.busy;
  fillFree(ctx, run.board);
  run.board.blocks = mergeFree([...run.board.blocks, ...absorbableGaps(ctx, run.board.blocks)], maxFree(ctx));
  warnings.push(...floorWarnings(ctx, run.board.blocks));
  const sorted = sortCuts(cuts);
  const softNeedsAnswer = [...base.softAsk, ...(atRisk.length > 0 || sorted.some((c) => c.stage !== "free") ? base.softPlaced : [])];
  const blocks = withBlockKeys(ctx, run.board.blocks).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { blocks, warnings, atRisk, cuts: sorted, softNeedsAnswer };
}
