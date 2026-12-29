"use client";

import Link from "next/link";
import type { AgentRun } from "@ops-hub/client";
import type { Lane } from "@/lib/ops/lane";
import type { Agent } from "@/lib/ops/agents";
import { definitionHref, sourceHref, type AgentDefinition } from "@/lib/ops/agent-definition";
import { BODY, H1, H2, LABEL, Section } from "./bits";
import { When } from "./display";
import { LINK, MONO } from "./dash";
import { AgentRunForm } from "./agent-run-form";
import { JobEta } from "./eta";
import { jobHref } from "./shell";

/**
 * One agent: what it does, its tier and tools, the Run form (or why it can't be started by hand), its last runs
 * and its definition file as plain text. `runs` null: the hub did not answer; `definition` null: only the link.
 */
export function AgentDetailPane({ agent, lane, runs, definition }: { agent: Agent; lane: Lane; runs: AgentRun[] | null; definition: AgentDefinition | null }) {
  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-6">
      <p className={LABEL}><Link href={`/ops/work-mode/agents?lane=${lane}`} className={LINK}>Agents</Link></p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <h1 className={H1} translate="no">{agent.id}</h1>
        {agent.deprecated ? <span className="rounded-tile bg-wm-amber-dim px-2 py-0.5 text-xs leading-4 text-wm-amber">Deprecated</span> : null}
      </div>
      <p className={`${BODY} mt-2 max-w-2xl`}>{agent.does}</p>
      <ul className={`${BODY} mt-2 max-w-2xl list-disc space-y-1 pl-5`}>{agent.how.map((h) => <li key={h}>{h}</li>)}</ul>
      <dl className={`${BODY} mt-4 grid max-w-2xl grid-cols-[auto_1fr] gap-x-4 gap-y-1`}>
        <dt className={LABEL}>Started by</dt><dd>{agent.startedBy}</dd>
        <dt className={LABEL}>Tier</dt><dd>{definition?.model ?? "Set per job (Sonnet or Opus) or by its role"}</dd>
        <dt className={LABEL}>Tools</dt><dd className={MONO} translate="no">{definition ? definition.tools.join(", ") || "none listed" : "see the definition file"}</dd>
      </dl>

      <Section title="Run" className="mt-6">
        <AgentRunForm agent={agent} lane={lane} />
      </Section>

      <section aria-labelledby="agent-runs" className="mt-6 grid gap-2">
        <h2 id="agent-runs" className={H2}>Last runs in the {lane} lane</h2>
        {runs === null ? <p className={LABEL}>Could not load the runs from the hub.</p>
          : runs.length === 0 ? <p className={LABEL}>No runs in the last 30 days.</p> : (
            <ul className={`${BODY} grid gap-1`}>
              {runs.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-3">
                  <span className={MONO}><When at={r.started_at} /></span>
                  <span>{r.running ? "running" : r.outcome ?? "unknown"}</span>
                  {r.job_id ? <Link href={jobHref(r.job_id)} className={LINK}>{r.job_title ?? r.job_id}</Link> : null}
                  {r.running && r.job_id ? <JobEta id={r.job_id} /> : null}
                </li>
              ))}
            </ul>
          )}
      </section>

      <section aria-labelledby="agent-definition" className="mt-6 grid gap-2">
        <h2 id="agent-definition" className={H2}>Definition</h2>
        {agent.definition ? (
          <>
            <a href={definitionHref(agent.definition)} className={`${LINK} justify-self-start`} target="_blank" rel="noreferrer">{agent.definition} on GitHub</a>
            {definition ? <pre className={`${MONO} max-h-[32rem] overflow-auto rounded-tile border border-wm-border bg-wm-card p-3 whitespace-pre-wrap`}>{definition.text}</pre> : null}
          </>
        ) : <a href={sourceHref(agent.id)} className={`${LINK} justify-self-start`} target="_blank" rel="noreferrer">src/{agent.id} on GitHub</a>}
      </section>
    </div>
  );
}
