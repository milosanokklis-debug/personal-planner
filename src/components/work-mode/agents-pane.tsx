"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { Lane } from "@/lib/ops/lane";
import { AGENTS, talkHref, type Agent, type AgentGroup } from "@/lib/ops/agents";
import { isPlannerPage } from "@/lib/planner-flag";
import { BODY, H1, H2, LABEL } from "./bits";
import { WmButton } from "./controls";
import { LINK } from "./dash";

const GROUPS: { group: AgentGroup; title: string }[] = [
  { group: "coding", title: "Coding agents" },
  { group: "life", title: "Life agents" },
  { group: "chat", title: "Chat agents" },
  { group: "helpers", title: "Helper agents" },
];

function AgentCard({ agent, lane, plannerOn }: { agent: Agent; lane: Lane; plannerOn: boolean }) {
  const [open, setOpen] = React.useState(false);
  const uid = React.useId();
  return (
    <article aria-labelledby={`${uid}-h`} className="grid content-start gap-2 rounded-tile border border-wm-border bg-wm-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${uid}-h`} className="text-[14px] leading-5 font-bold"><Link href={`/ops/work-mode/agents/${agent.id}?lane=${lane}`} className={LINK}>{agent.id}</Link></h3>
        {agent.deprecated ? <span className="rounded-tile bg-wm-amber-dim px-2 py-0.5 text-xs leading-4 text-wm-amber">Deprecated</span> : null}
      </div>
      <p className={BODY}>{agent.does}</p>
      <p className={`${LABEL}`}>Started by: {agent.startedBy}</p>
      {agent.chat.kind === "none" ? (
        <p className={LABEL}>{agent.chat.note}</p>
      ) : !plannerOn && isPlannerPage(agent.chat.href) ? (
        <p className={LABEL}>Web chat is hidden while the planner is off</p>
      ) : (
        <WmButton asChild variant="primary" className="justify-self-start"><Link href={agent.chat.href}>Start chat</Link></WmButton>
      )}
      {agent.run.kind === "timer" ? <WmButton asChild className="justify-self-start"><Link href={`/ops/work-mode/agents/timers#${agent.id}`}>Schedule and settings</Link></WmButton> : null}
      {agent.talk ? <WmButton asChild className="justify-self-start"><Link href={talkHref(agent.id, lane)}>Talk to this agent</Link></WmButton> : null}
      <WmButton variant="ghost" aria-expanded={open} aria-controls={`${uid}-b`} onClick={() => setOpen(!open)} className="-mx-1 justify-self-start px-1">
        <ChevronDown aria-hidden strokeWidth={1.75} className={`size-4 transition-transform ${open ? "" : "-rotate-90"}`} />
        How it works
      </WmButton>
      {open ? (
        <ul id={`${uid}-b`} className={`${BODY} list-disc space-y-1 pl-5`}>
          {agent.how.map((h) => <li key={h}>{h}</li>)}
        </ul>
      ) : null}
    </article>
  );
}

/** Every agent of the setup, by group, from the static catalog. */
export function AgentsPane({ lane, plannerOn = true }: { lane: Lane; plannerOn?: boolean }) {
  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-6">
      <h1 className={H1}>Agents</h1>
      <p className={`${LABEL} mt-1`}>What each agent does, how it works and what starts it. Open one to run it or see its runs.</p>
      {GROUPS.map(({ group, title }) => (
        <section key={group} aria-labelledby={`agents-${group}`} className="mt-6 grid gap-3">
          <h2 id={`agents-${group}`} className={H2}>{title}</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {AGENTS.filter((a) => a.group === group).map((a) => <AgentCard key={a.id} agent={a} lane={lane} plannerOn={plannerOn} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
