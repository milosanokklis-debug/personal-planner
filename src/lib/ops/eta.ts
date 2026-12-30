import type { JobHistoryItem } from "@ops-hub/client";
import { activeFlags } from "./board";
import { estimateOf } from "./estimate";
import type { Job } from "./job-state";
import { NORMAL } from "./priority";
import { ownerQuestions } from "./work-mode-stats";
import { formatIn, zoneName } from "./zone";

const MIN = 60_000;

/** Minutes of work, from its quick end to its slow end. */
export type Span = { lo: number; hi: number };
/** Work counted from a moment that does not move while the facts stay the same. */
export type Run = { start: number; span: Span };

/** What the facts say about a finish, without a clock, so the server and the browser print the same text. */
export type EtaPlan =
  | { kind: "clock"; runs: Run[]; /** Work after the last run ends. */ rest: Span; /** Not from a sized, started job. */ rough: boolean; basis: string }
  | { kind: "wait"; /** null: not sized. */ left: Span | null; waitsFor: string; basis: string }
  | { kind: "none"; text: string };

export type EtaFacts = {
  /** Every job the hub lists, closed ones too. */
  jobs: Job[];
  /** The hub's finished jobs with their build minutes. */
  history: JobHistoryItem[];
  /** Build starts by job id, for jobs whose listed progress no longer reaches back to it. */
  starts: Record<string, number>;
};

export const NO_WORK: Span = { lo: 0, hi: 0 };
export const add = (a: Span, b: Span): Span => ({ lo: a.lo + b.lo, hi: a.hi + b.hi });
export const NOT_SIZED: EtaPlan = { kind: "none", text: "No ETA yet · not sized, no history" };

/** A failed job is not over: a retry starts it again. */
export const isOver = (j: { state: string }) => ["done", "dead", "cancelled"].includes(j.state);

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0) || 0;

/** The listener writes "builder started on ..." when a Builder claims the job; the hub has no field for it. */
const BUILD_START = /^builder started/i;
const STATE_CHANGE = /^(builder|qualifier) started|^approved by/i;

export function listedStart(j: Job): number | null {
  return Math.max(0, ...(j.progress ?? []).filter((p) => BUILD_START.test(p.text)).map((p) => ms(p.at))) || null;
}

const buildStart = (j: Job, facts: EtaFacts) => Math.max(listedStart(j) ?? 0, facts.starts[j.id] ?? 0) || null;

const changesOf = (j: Job) => [
  ms(j.created_at), ms(j.handoff_at), ms(j.scheduled?.released_at),
  ...(j.questions ?? []).map((q) => ms(q.answered_at)),
  ...(j.progress ?? []).filter((p) => STATE_CHANGE.test(p.text)).map((p) => ms(p.at)),
];

/** The newest known state change of these jobs; an open job's own activity does not count, it would move the ETA with every note. */
export const newestChange = (jobs: Job[]) => Math.max(0, ...jobs.flatMap((j) => (isOver(j) ? [ms(j.last_activity_at)] : changesOf(j))));

const quantile = (sorted: number[], q: number) => {
  const i = (sorted.length - 1) * q;
  const below = sorted[Math.floor(i)];
  return below + (sorted[Math.ceil(i)] - below) * (i % 1);
};

/** The middle half of the lane's finished builds: of the same repo when it has 3, else of the whole lane. */
export function historySpan(lane: string, repo: string | null, facts: EtaFacts): { span: Span; from: string } | null {
  const inLane = new Set(facts.jobs.filter((j) => j.lane === lane).map((j) => j.id));
  const built = facts.history.filter((h) => inLane.has(h.id) && h.builder_minutes !== null);
  const same = built.filter((h) => h.repo === repo);
  const from = same.length >= 3 ? same : built;
  if (from.length < 3) return null;
  const minutes = from.map((h) => h.builder_minutes!).sort((a, b) => a - b);
  return {
    span: { lo: Math.round(quantile(minutes, 0.25)), hi: Math.round(quantile(minutes, 0.75)) },
    from: `like the last ${from.length} jobs of this ${from === same ? "repo" : "lane"}`,
  };
}

export type Size = { span: Span; sized: boolean; basis: string };

export function sizeOf(j: Job, facts: EtaFacts): Size | null {
  const e = estimateOf(j);
  if (e?.min_minutes !== undefined && e.max_minutes !== undefined) {
    const span = { lo: e.min_minutes, hi: e.max_minutes };
    return { span, sized: true, basis: `sized at ${duration(span)}` };
  }
  const h = historySpan(j.lane, j.repo, facts);
  return h && { span: h.span, sized: false, basis: `not sized, ${h.from}` };
}

const BUILDING: string[] = ["building", "claimed", "running", "review"];
/** Its build start sets its ETA: it builds, or it stopped to ask. */
export const hasStarted = (j: Job) => [...BUILDING, "needs_answers", "questions"].includes(j.state);
const QUEUED: string[] = ["approved", "ready"];
const WAITS_FOR: Record<string, string> = {
  awaiting_approval: "your approval",
  needs_answers: "your answer",
  questions: "your answer",
  failed: "a retry",
  draft: "you to submit it",
  paused: "you to resume it",
};

/** What stops the job until somebody acts, and since when; null when it moves on its own. */
function blockOf(j: Job): { waitsFor: string; since: number | null } | null {
  const help = activeFlags(j).find((f) => f.kind === "helpmee");
  if (help) return { waitsFor: "your help", since: ms(help.set_at) };
  const [mine] = ownerQuestions(j);
  if (mine) return { waitsFor: "your answer", since: ms(mine.asked_at) };
  if (BUILDING.includes(j.state) || QUEUED.includes(j.state) || j.state === "qualifying") return null;
  const open = (j.questions ?? []).find((q) => q.answer === null);
  if (open) return { waitsFor: "an answer from the PM", since: ms(open.asked_at) };
  return { waitsFor: WAITS_FOR[j.state] ?? `the hub (${j.state})`, since: null };
}

/** How one open job moves: a build or a schedule with its own start, work in the queue, or a wait. */
export type Step = { kind: "run"; start: number; /** A build with a known start. */ known: boolean } | { kind: "queued" } | { kind: "wait"; waitsFor: string; /** Build minutes already used when the wait began. */ used: number };

export function stepOf(j: Job, facts: EtaFacts): Step {
  const s = j.state === "draft" && !j.scheduled?.released_at ? j.scheduled : null;
  if (s) {
    const due = ms(s.due_at ?? s.start_at);
    if (s.trigger_failed) return { kind: "wait", waitsFor: "you: the job it follows failed", used: 0 };
    return due ? { kind: "run", start: due, known: false } : { kind: "wait", waitsFor: "the job it follows", used: 0 };
  }
  const start = buildStart(j, facts);
  const block = blockOf(j);
  if (block) return { kind: "wait", waitsFor: block.waitsFor, used: start && block.since ? Math.max(0, (block.since - start) / MIN) : 0 };
  if (!BUILDING.includes(j.state)) return { kind: "queued" };
  return { kind: "run", start: start ?? newestChange([j]), known: start !== null };
}

/** The time left of `span` after `used` minutes, by the same step rule as a running build. */
export function leftOf(span: Span, used: number): Span {
  const w = heldWindow({ start: 0, span }, used * MIN);
  return { lo: Math.max(0, Math.round(w.lo / MIN - used)), hi: Math.round(w.hi / MIN - used) };
}

/** The hub's queue order; a hub before v3.122 sends no queue level and claims by the set priority. */
const queueLevel = (j: Job) => j.queue_priority ?? j.priority ?? NORMAL;
const claimedBefore = (a: Job, b: Job) => queueLevel(a) - queueLevel(b) || (b.queue_restarted ?? 0) - (a.queue_restarted ?? 0)
  || ms(a.created_at) - ms(b.created_at) || a.id.localeCompare(b.id);

/** A job's finish as far as the facts go; null for a closed job. */
export function jobPlan(j: Job, facts: EtaFacts): EtaPlan | null {
  if (isOver(j)) return null;
  const size = sizeOf(j, facts);
  const step = stepOf(j, facts);
  if (step.kind === "wait") return { kind: "wait", left: size && leftOf(size.span, step.used), waitsFor: step.waitsFor, basis: size?.basis ?? "" };
  if (!size) return NOT_SIZED;
  if (step.kind === "run" && step.start) {
    return { kind: "clock", runs: [{ start: step.start, span: size.span }], rest: NO_WORK, rough: !step.known || !size.sized, basis: size.basis };
  }

  const sameRepo = j.repo === null ? [] : facts.jobs.filter((o) => o.id !== j.id && o.repo === j.repo && o.lane === j.lane);
  const ahead = sameRepo.filter((o) => BUILDING.includes(o.state) || (QUEUED.includes(o.state) && claimedBefore(o, j) < 0));
  const runs: Run[] = [];
  let rest = size.span;
  for (const o of ahead) {
    const span = sizeOf(o, facts)?.span ?? NO_WORK;
    const s = stepOf(o, facts);
    if (s.kind === "run" && s.start) runs.push({ start: s.start, span });
    else rest = add(rest, s.kind === "wait" ? leftOf(span, s.used) : span);
  }
  const basis = ahead.length ? `${size.basis}, ${ahead.length} job${ahead.length === 1 ? "" : "s"} ahead` : size.basis;
  return clockPlan(runs, rest, newestChange([j, ...ahead, ...sameRepo.filter(isOver)]), true, basis);
}

/** With nothing running, the work counts from the newest known change; with no such change there is no clock time to give. */
export function clockPlan(runs: Run[], rest: Span, since: number, rough: boolean, basis: string): EtaPlan {
  if (runs.length) return { kind: "clock", runs, rest, rough, basis };
  if (!since) return { kind: "wait", left: rest, waitsFor: "a Builder", basis };
  return { kind: "clock", runs: [{ start: since, span: rest }], rest: NO_WORK, rough, basis };
}

type Window = { lo: number; hi: number; late: boolean };

/** Past its range a run moves in whole steps from its start, so between two steps every render says the same. */
function heldWindow({ start, span }: Run, now: number): Window {
  const top = start + span.hi * MIN;
  if (now <= top) return { lo: start + span.lo * MIN, hi: top, late: false };
  const step = Math.max(15, span.hi / 2) * MIN;
  const next = top + Math.ceil((now - top) / step) * step;
  return { lo: next, hi: next, late: true };
}

export function duration({ lo, hi }: Span): string {
  const range = (a: number, b: number) => (a === b ? `${a}` : `${a}-${b}`);
  const hours = (m: number) => Math.round(m / 30) / 2;
  return hi < 120 ? `${range(lo, hi)} min` : `${range(hours(lo), hours(hi))} h`;
}

function clockRange(lo: number, hi: number, now: number, zone: string): string {
  const today = formatIn(zone, now, "day");
  const part = (at: number) => {
    const [time, half] = formatIn(zone, at, "time").split(" ");
    const day = formatIn(zone, at, "day");
    return { day, date: day === today ? "" : `${day}, `, time, half, name: zoneName(zone, at) };
  };
  const a = part(lo);
  const b = part(hi);
  const end = `${b.time} ${b.half} ${b.name}`;
  if (a.name !== b.name) return `${a.date}${a.time} ${a.half} ${a.name}-${a.day === b.day ? "" : b.date}${end}`;
  if (a.day !== b.day) return `${a.date}${a.time} ${a.half}-${b.date}${end}`;
  if (a.time === b.time && a.half === b.half) return `${a.date}${end}`;
  return `${a.date}${a.time}${a.half === b.half ? "" : ` ${a.half}`}-${end}`;
}

/** The line an owner reads; `full` adds what it is based on. */
export function etaText(plan: EtaPlan, now: number, zone: string, full = false): { text: string; late: boolean } {
  if (plan.kind === "none") return { text: plan.text, late: false };
  const basis = full && plan.basis ? ` · ${plan.basis}` : "";
  if (plan.kind === "wait") {
    const { left, waitsFor } = plan;
    if (left?.hi === 0) return { text: `Waits for ${waitsFor}${basis}`, late: false };
    return { text: `${left ? `~${duration(left)} left` : "Not sized yet"} · waits for ${waitsFor}${basis}`, late: false };
  }
  const windows = plan.runs.map((r) => heldWindow(r, now));
  const late = windows.some((w) => w.late);
  const lo = Math.max(...windows.map((w) => w.lo)) + plan.rest.lo * MIN;
  const hi = Math.max(...windows.map((w) => w.hi)) + plan.rest.hi * MIN;
  const eta = `ETA ~${clockRange(lo, hi, now, zone)}`;
  const label = plan.rough ? `${late ? "rough" : "Rough"} ${eta}` : eta;
  return { text: `${late ? "Running late · " : ""}${label}${basis}`, late };
}
