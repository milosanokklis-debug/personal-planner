import type { ProjectSummary } from "@ops-hub/client";
import { add, clockPlan, historySpan, isOver, leftOf, newestChange, NO_WORK, NOT_SIZED, sizeOf, stepOf, type EtaFacts, type EtaPlan, type Run, type Span } from "./eta";

/** What a project's finish depends on. */
export type EtaProject = Pick<ProjectSummary, "id" | "lane" | "state" | "drive" | "updated_at" | "verify_requested_at" | "estimate" | "sections">;

const times = (s: Span, n: number): Span => ({ lo: Math.round(s.lo * n), hi: Math.round(s.hi * n) });

/** One not-started section: its share of the plan's estimate, else what the lane's jobs usually take. */
export function sectionSpan(p: EtaProject, facts: EtaFacts): Span | null {
  const e = p.estimate;
  if (e?.min_minutes !== undefined && e.max_minutes !== undefined && p.sections.total > 0) {
    return { lo: e.min_minutes / p.sections.total, hi: e.max_minutes / p.sections.total };
  }
  return historySpan(p.lane, null, facts)?.span ?? null;
}

/** The project's finish: the last running build's held finish, then the ranges of all its other open work; null when it is done. */
export function projectPlan(p: EtaProject, facts: EtaFacts): EtaPlan | null {
  if (p.state === "done" || p.state === "archived") return null;
  const all = facts.jobs.filter((j) => j.project_id === p.id);
  const jobs = all.filter((j) => j.project_role !== "plan");
  const open = jobs.filter((j) => !isOver(j));

  const runs: Run[] = [];
  const waits: string[] = [];
  let rest = NO_WORK;
  let whole = NO_WORK;
  let unsized = 0;
  let known = true;
  for (const j of open) {
    const size = sizeOf(j, facts);
    const step = stepOf(j, facts);
    if (step.kind === "wait") waits.push(step.waitsFor);
    if (!size) {
      unsized++;
      continue;
    }
    const left = step.kind === "wait" ? leftOf(size.span, step.used) : size.span;
    whole = add(whole, left);
    if (step.kind === "run" && step.start) runs.push({ start: step.start, span: size.span });
    else rest = add(rest, left);
    known &&= step.kind === "run" && step.known && size.sized;
  }

  const lost = Math.max(0, p.sections.failed - open.filter((j) => j.state === "failed").length);
  const notStarted = p.sections.ready + p.sections.blocked;
  const planned = notStarted + lost;
  const per = planned ? sectionSpan(p, facts) : null;
  if (per) {
    rest = add(rest, times(per, planned));
    whole = add(whole, times(per, planned));
  } else unsized += planned;

  const basis = [
    waits.length ? `${waits.length} job${waits.length === 1 ? " waits" : "s wait"}` : "",
    unsized ? `${unsized} not sized` : "",
  ].filter(Boolean).join(", ");
  const wait = (left: Span, waitsFor: string): EtaPlan => ({ kind: "wait", left: left.hi || !unsized ? left : null, waitsFor, basis });

  if (p.state === "paused") return wait(whole, "you to resume it");
  if (p.state === "planning") {
    const e = p.estimate;
    const left = e?.min_minutes !== undefined && e.max_minutes !== undefined ? { lo: e.min_minutes, hi: e.max_minutes } : whole.hi ? whole : null;
    const plan = all.find((j) => j.project_role === "plan" && !isOver(j));
    const step = plan && stepOf(plan, facts);
    return { kind: "wait", left, waitsFor: !step ? "you to start it" : step.kind === "wait" ? step.waitsFor : "the plan", basis };
  }

  const moving = open.length > waits.length;
  if (!moving) {
    if (waits.length) return wait(rest, waits[0]);
    if (lost && !p.sections.ready) return wait(rest, "you to retry or skip a section");
    if (notStarted && p.drive === "plan") return wait(rest, "you to start the next section");
    if (!planned) return p.verify_requested_at ? wait(rest, "the PM's final check") : { kind: "none", text: "No open work" };
  }
  if (!runs.length && !rest.hi) return NOT_SIZED;
  return clockPlan(runs, rest, newestChange(jobs) || Date.parse(p.updated_at), !known || unsized > 0 || rest.hi > 0, basis);
}
