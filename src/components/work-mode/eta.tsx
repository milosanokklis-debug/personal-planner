"use client";

import * as React from "react";
import { etaText, isOver, type EtaPlan } from "@/lib/ops/eta";
import type { Etas } from "@/lib/ops/etas";
import { MONO } from "./bits";
import { useNow, useZone } from "./display";

const NO_DATA: EtaPlan = { kind: "none", text: "No ETA yet" };

const Plans = React.createContext<Etas | null>(null);

/** The ETAs the lists and pages below read by id; null (the hub did not answer) shows none. */
export function EtaPlans({ value, children }: { value: Etas | null; children: React.ReactNode }) {
  return <Plans value={value}>{children}</Plans>;
}

/** A plan as text in the user's zone; `full` adds what it is based on. */
export function EtaText({ plan, full }: { plan: EtaPlan; full?: boolean }) {
  return etaText(plan, useNow(), useZone(), full).text;
}

type LineProps = { full?: boolean; className?: string };

function EtaLine({ plan, full, className = "", testId }: LineProps & { plan: EtaPlan; testId: string }) {
  const { text, late } = etaText(plan, useNow(), useZone(), full);
  return (
    <span data-testid={testId} className={`block min-w-0 text-xs leading-4 break-words whitespace-normal tabular-nums ${late ? "text-wm-amber" : "text-wm-muted"} ${MONO} ${className}`}>
      {text}
    </span>
  );
}

/** An open job's ETA. Leave out `state` where the caller does not know it: only a job with a plan then shows one. */
export function JobEta({ id, state, ...line }: LineProps & { id: string; state?: string }) {
  const plans = React.useContext(Plans);
  if (!plans || (state && isOver({ state }))) return null;
  const plan = plans.jobs[id] ?? (state ? NO_DATA : null);
  return plan ? <EtaLine plan={plan} testId={`eta-${id}`} {...line} /> : null;
}

/** An open project's ETA; `state` as for a job. */
export function ProjectEta({ id, state, ...line }: LineProps & { id: string; state?: string }) {
  const plans = React.useContext(Plans);
  if (!plans || state === "done" || state === "archived") return null;
  const plan = plans.projects[id] ?? (state ? NO_DATA : null);
  return plan ? <EtaLine plan={plan} testId={`project-eta-${id}`} {...line} /> : null;
}
