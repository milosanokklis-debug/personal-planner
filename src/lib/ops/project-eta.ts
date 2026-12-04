import type { Project, ProjectSummary } from "@ops-hub/client";
import { clock, type Estimate } from "./estimate";

/** Hub v3.37 GET /projects row fields. Typed here: the vendored client (0.16.0) predates them; an older hub omits them. */
type SummaryEta = { estimate?: Estimate | null; remaining?: { open_jobs: number; sized_jobs: number; min_minutes: number; max_minutes: number } };

export type EtaInput = {
  state: string; plan: Estimate | null; sections: number; notStarted: number;
  openJobs: number; sizedJobs: number; min: number; max: number;
};

const CLOSED = ["done", "dead", "cancelled"];

export function etaInputFromSummary(p: ProjectSummary): EtaInput {
  const { estimate, remaining } = p as ProjectSummary & SummaryEta;
  return {
    state: p.state, plan: estimate ?? null, sections: p.sections.total, notStarted: p.sections.ready + p.sections.blocked,
    openJobs: remaining?.open_jobs ?? 0, sizedJobs: remaining?.sized_jobs ?? 0, min: remaining?.min_minutes ?? 0, max: remaining?.max_minutes ?? 0,
  };
}

export function etaInputFromProject(p: Project): EtaInput {
  const open = p.jobs.map((j) => ({ ...j, estimate: (j as { estimate?: Estimate | null }).estimate ?? null }))
    .filter((j) => j.project_role !== "plan" && !CLOSED.includes(j.state));
  const sized = open.flatMap((j) => (j.estimate?.min_minutes !== undefined && j.estimate.max_minutes !== undefined ? [j.estimate] : []));
  return {
    state: p.state, plan: (p.estimate as Estimate | null | undefined) ?? null, sections: p.sections.length,
    notStarted: p.sections.filter((s) => (s.state === "ready" || s.state === "blocked") && !s.job).length,
    openJobs: open.length, sizedJobs: sized.length,
    min: sized.reduce((t, e) => t + e.min_minutes!, 0), max: sized.reduce((t, e) => t + e.max_minutes!, 0),
  };
}

const duration = (lo: number, hi: number) => {
  if (hi < 120) return `${lo}-${hi} min`;
  const h = (m: number) => Math.round(m / 30) / 2;
  return `${h(lo)}-${h(hi)} h`;
};

const DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

function finish(now: number, lo: number, hi: number): string {
  const today = DAY.format(now);
  const end = (ms: number) => {
    const d = DAY.format(ms);
    const [time, period] = clock(ms);
    return { day: d === today ? "" : `${d}, `, time, period };
  };
  const a = end(now + lo * 60_000);
  const b = end(now + hi * 60_000);
  if (a.day === b.day && a.period === b.period) return `${a.day}${a.time}-${b.time} ${b.period}`;
  return `${a.day}${a.time} ${a.period}-${b.day}${b.time} ${b.period}`;
}

/** A project's estimated time left and finish (ET), summing its open work one after another from now; null when it is done. */
export function projectEta(i: EtaInput, now: Date): { text: string; label: string } | null {
  if (i.state === "done" || i.state === "archived") return null;
  const r = i.plan?.min_minutes !== undefined && i.plan.max_minutes !== undefined ? { lo: i.plan.min_minutes, hi: i.plan.max_minutes } : null;
  const per = r && i.sections > 0 ? { lo: r.lo / i.sections, hi: r.hi / i.sections } : null;
  const plan = i.sections === 0 ? (r ?? { lo: 0, hi: 0 }) : { lo: i.notStarted * (per?.lo ?? 0), hi: i.notStarted * (per?.hi ?? 0) };
  const lo = Math.round(i.min + plan.lo);
  const hi = Math.round(i.max + plan.hi);
  const unsized = i.openJobs - i.sizedJobs + (per ? 0 : i.notStarted);
  if (hi === 0) return { text: "No estimate yet", label: "Estimate: none yet, jobs not sized" };
  const span = duration(lo, hi);
  const at = i.state === "paused" ? null : finish(now.getTime(), lo, hi);
  return {
    text: `Est. ~${span} left · ${at ? `ETA ~${at} ET` : "paused"}${unsized > 0 ? ` · ${unsized} unsized` : ""}`,
    label: `Estimate: about ${span} of work left, summed one after another, ${at ? `finishing about ${at} Eastern Time` : "paused"}${unsized > 0 ? `; ${unsized} not sized yet` : ""}`,
  };
}
