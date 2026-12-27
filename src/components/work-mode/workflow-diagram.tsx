import * as React from "react";
import type { WorkflowRole, WorkflowStep, WorkflowView } from "@/lib/ops/workflow";
import { cn } from "@/lib/utils";
import { WmButton } from "./controls";

const LEVEL = 11;
const EDGE = 8;

type OnRole = (role: WorkflowRole, opener: HTMLElement) => void;

type Tone = "owner" | "planned" | "plain";
/** A drawn connection: x in percent of the width, `level` 0 nearest the main row. */
type Wire = { x1: number; x2: number; level: number; atStart: boolean; atEnd: boolean; tone: Tone };

const overlaps = (a: Wire, b: Wire) => Math.min(a.x1, a.x2) <= Math.max(b.x1, b.x2) && Math.min(b.x1, b.x2) <= Math.max(a.x1, a.x2);

/** Gives each wire the lowest level where it touches no other, the shortest first. */
function levelled(wires: Omit<Wire, "level">[]): Wire[] {
  const out: Wire[] = [];
  for (const w of [...wires].sort((a, b) => Math.abs(a.x1 - a.x2) - Math.abs(b.x1 - b.x2))) {
    const wire = { ...w, level: 0 };
    while (out.some((o) => o.level === wire.level && overlaps(o, wire))) wire.level++;
    out.push(wire);
  }
  return out;
}

/** The main steps that do not simply follow each other: loops back and shortcuts, drawn over the row. */
export function loopWires({ steps, arrows }: WorkflowView): Wire[] {
  const main = steps.filter((s) => s.lane === "main");
  const at = new Map(main.map((s, i) => [s.id, i]));
  return levelled(arrows.flatMap((a) => {
    const from = at.get(a.from), to = at.get(a.to);
    if (from === undefined || to === undefined || to === from + 1) return [];
    const planned = main[from].status === "planned" || main[to].status === "planned";
    return [{ x1: ((from + 0.65) / main.length) * 100, x2: ((to + 0.35) / main.length) * 100, atStart: false, atEnd: true, tone: planned ? "planned" : "plain" }];
  }));
}

/** One wire per main step and side step that lead to each other, whichever way. */
export function branchWires({ steps, arrows }: WorkflowView): Wire[] {
  const main = steps.filter((s) => s.lane === "main");
  const side = steps.filter((s) => s.lane === "side");
  const leads = (from: string, to: string) => arrows.some((a) => a.from === from && a.to === to);
  const pairs = main.flatMap((m, i) => side.map((s, j) => ({ m, s, i, j, out: leads(m.id, s.id), back: leads(s.id, m.id) }))).filter((p) => p.out || p.back);
  const port = (cell: number, cells: number, mine: typeof pairs, me: (typeof pairs)[number]) => ((cell + (mine.indexOf(me) + 1) / (mine.length + 1)) / cells) * 100;
  return levelled(pairs.map((p) => ({
    x1: port(p.i, main.length, pairs.filter((o) => o.i === p.i), p),
    x2: port(p.j, side.length, pairs.filter((o) => o.j === p.j), p),
    atStart: p.back, atEnd: p.out,
    tone: p.s.actor === "owner" ? "owner" : p.m.status === "planned" || p.s.status === "planned" ? "planned" : "plain",
  })));
}

const STROKE: Record<Tone, string> = { owner: "text-wm-amber", planned: "text-wm-subtle", plain: "text-wm-muted" };

function Head({ x, y, up }: { x: number; y: number; up?: boolean }) {
  return <svg x={`${x}%`} y={y} overflow="visible"><path d={up ? "M-3.5 5 0 0 3.5 5" : "M-3.5 -5 0 0 3.5 -5"} fill="none" stroke="currentColor" strokeWidth="1.25" /></svg>;
}

/** The band of wires over (`loops`) or under the main row. */
function Wires({ wires, loops }: { wires: Wire[]; loops?: boolean }) {
  if (!wires.length) return null;
  const height = Math.max(...wires.map((w) => w.level)) * LEVEL + 2 * EDGE;
  const start = loops ? height : 0;
  return (
    <svg aria-hidden width="100%" height={height} className="hidden overflow-visible xl:block">
      {wires.map((w, i) => {
        const y = loops ? height - EDGE - w.level * LEVEL : EDGE + w.level * LEVEL;
        const line = { stroke: "currentColor", strokeWidth: 1.25, strokeDasharray: w.tone === "planned" ? "4 3" : undefined };
        return (
          <g key={i} className={STROKE[w.tone]}>
            <line x1={`${w.x1}%`} x2={`${w.x1}%`} y1={start} y2={y} {...line} />
            <line x1={`${w.x1}%`} x2={`${w.x2}%`} y1={y} y2={y} {...line} />
            <line x1={`${w.x2}%`} x2={`${w.x2}%`} y1={y} y2={height} {...line} />
            {w.atStart ? <Head x={w.x1} y={start} up /> : null}
            {w.atEnd ? <Head x={w.x2} y={height} /> : null}
          </g>
        );
      })}
    </svg>
  );
}

const TAG = "w-fit rounded-tile px-1.5 text-xs leading-5 font-semibold";
export const YouTag = () => <span className={cn(TAG, "bg-wm-amber text-wm-backdrop")}>You</span>;
export const PlannedTag = () => <span className={cn(TAG, "border border-dashed border-wm-subtle text-wm-muted")}>Planned</span>;

function StepCard({ step, role, from, onRole }: { step: WorkflowStep; role?: WorkflowRole; from?: string; onRole: OnRole }) {
  const owner = step.actor === "owner";
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col items-start gap-1.5 rounded-tile border bg-wm-card p-2.5 font-stretch-75%",
      step.status === "planned" ? "border-dashed border-wm-subtle" : "border-wm-border-strong",
      owner && "border-wm-amber bg-linear-to-r from-wm-amber-dim to-wm-amber-dim")}>
      <span className="text-[14px] leading-[18px] font-semibold text-wm-text">{step.name}</span>
      {from ? <span className="text-[13px] leading-4 text-wm-muted">From: {from}</span> : null}
      <span className="mt-auto flex flex-wrap items-center gap-1.5">
        {owner ? <YouTag /> : null}
        {step.actor === "system" ? <span className="text-[13px] leading-5 text-wm-muted">Automatic</span> : null}
        {role ? (
          <WmButton onClick={(e) => onRole(role, e.currentTarget)} aria-haspopup="dialog" className="h-auto shrink px-2 text-left whitespace-normal md:min-h-7">
            {role.name}<span className="sr-only">: details</span>
          </WmButton>
        ) : null}
        {step.status === "planned" ? <PlannedTag /> : null}
      </span>
    </div>
  );
}

const GRID = "grid grid-cols-1 xl:grid-cols-[repeat(var(--wm-cols),minmax(0,1fr))]";
const cols = (n: number) => ({ "--wm-cols": n }) as React.CSSProperties;

function Arrow({ dashed }: { dashed: boolean }) {
  return (
    <span aria-hidden className="grid place-items-center text-wm-muted xl:absolute xl:top-1/2 xl:-right-2 xl:z-[1] xl:-translate-y-1/2">
      <svg viewBox="0 0 12 20" width="12" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" className="xl:h-4 xl:w-4 xl:-rotate-90">
        <path d="M6 1V18" strokeDasharray={dashed ? "3 2" : undefined} /><path d="M2 14 6 18.5 10 14" />
      </svg>
    </span>
  );
}

/**
 * The flow as a picture: the main steps in a row (a column under `xl`), loops back over it, side steps under it.
 * Every connection with its label is in the text version (WorkflowWords); the wires here only show the shape.
 */
export function WorkflowDiagram({ view, onRole }: { view: WorkflowView; onRole: OnRole }) {
  const roles = new Map(view.roles.map((r) => [r.id, r]));
  const main = view.steps.filter((s) => s.lane === "main");
  const side = view.steps.filter((s) => s.lane === "side");
  const follows = (list: WorkflowStep[], i: number) => i + 1 < list.length && view.arrows.some((a) => a.from === list[i].id && a.to === list[i + 1].id);
  const row = (list: WorkflowStep[]) => (
    <ol className={GRID} style={cols(list.length)}>
      {list.map((s, i) => (
        <li key={s.id} className="relative flex min-w-0 flex-col xl:px-2">
          <StepCard step={s} role={roles.get(s.actor)} onRole={onRole}
            from={s.lane === "side" ? view.steps.filter((f) => view.arrows.some((a) => a.from === f.id && a.to === s.id)).map((f) => f.name).join(", ") : undefined} />
          {follows(list, i) ? <Arrow dashed={s.status === "planned" || list[i + 1].status === "planned"} /> : s.lane === "side" ? <span aria-hidden className="h-3 xl:hidden" /> : null}
        </li>
      ))}
    </ol>
  );
  return (
    <div role="group" aria-label="Diagram" className="min-w-0">
      <Wires wires={loopWires(view)} loops />
      {row(main)}
      <Wires wires={branchWires(view)} />
      <h2 className="mt-6 mb-2 text-base leading-6 font-[650] font-stretch-75% text-wm-text xl:sr-only">Side paths</h2>
      {row(side)}
    </div>
  );
}
