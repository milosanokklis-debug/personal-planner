"use client";

import * as React from "react";
import Link from "next/link";
import type { ManagedMode, ReadinessCondition, ReadinessCost, ReadinessState } from "@ops-hub/client";
import type { ManagedModeData } from "@/lib/ops/managed-mode";
import { BODY, H1, H2, LABEL, getJson, postJson } from "./bits";
import { When, useTimes } from "./display";
import { HubFailure, StatusChip, WmButton } from "./controls";
import { LINK } from "./job-check";
import { projectHref } from "./shell";
import { failure, refusal } from "./use-kanban";

const ROUTE = "/api/ops/managed-mode";
const STATE_TEXT: Record<ReadinessState, string> = { pass: "Pass", fail: "Fail", not_enough_data: "Not enough data" };
const MODE_TEXT = { classic: "Classic", managed: "AI-managed" } as const;

/** The four conditions for AI-managed mode as the main one, and how to use it. Nothing polls: the hub counts many rows per read. */
export function ReadinessPane({ initial }: { initial: ManagedModeData }) {
  const { shortDateTime } = useTimes();
  const [{ managed, readAt }, setData] = React.useState(initial);
  const [reading, setReading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [said, setSaid] = React.useState("");
  const refresh = async () => {
    setReading(true);
    const r = await getJson<ManagedModeData>(`${ROUTE}?refresh=1`);
    setReading(false);
    setError(r.ok ? "" : r.code === "old_hub" ? "The hub needs an update before this page works." : failure(r));
    setSaid(!r.ok ? "" : r.value.readAt === readAt ? "These numbers are under a minute old." : "The numbers are read again.");
    if (r.ok) setData(r.value);
  };
  const passed = managed.conditions.filter((c) => c.state === "pass").length;
  const total = managed.conditions.length;
  return (
    <section aria-labelledby="readiness-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 items-center border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="readiness-title" className={H1}>Is AI-managed mode ready?</h1>
      </header>
      <div className={`grid gap-6 px-4 py-4 text-wm-text md:px-6 ${BODY}`}>
        <div className="grid justify-items-start gap-2">
          <p className="font-semibold">{managed.ready ? `Ready: all ${total} conditions pass.` : `Not ready yet: ${passed} of ${total} conditions pass.`}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-wm-muted">
            <span>Read <When at={readAt} />.</span>
            <WmButton busy={reading} onClick={() => void refresh()}>Refresh</WmButton>
            <span role="status">{said}</span>
          </div>
          {error ? <HubFailure title={error} text={`These are the numbers as read ${shortDateTime(readAt)}.`} action="Try again" onRetry={() => void refresh()} /> : null}
        </div>
        <DefaultMode managed={managed} onSaved={setData} />
        <div className="grid items-start gap-3 xl:grid-cols-2">
          {managed.conditions.map((c) => <Condition key={c.key} condition={c} managed={managed} />)}
        </div>
        <Guide />
      </div>
    </section>
  );
}

/** The mode new projects start with. Before every condition passes, AI-managed needs the owner's yes to a dialog that names the others. */
function DefaultMode({ managed, onSaved }: { managed: ManagedMode; onSaved: (d: ManagedModeData) => void }) {
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");
  const isManaged = managed.default_mode === "managed";
  const change = async () => {
    const unmet = managed.conditions.filter((c) => c.state !== "pass").map((c) => `- ${describe(c, managed).title}: ${STATE_TEXT[c.state]}`);
    const early = !isManaged && !managed.ready;
    if (early && !window.confirm(`AI-managed mode is not ready yet:\n${unmet.join("\n")}\n\nMake it the default for new projects anyway?`)) return;
    setSaving(true);
    setError("");
    const r = await postJson<ManagedModeData>(ROUTE, { default_mode: isManaged ? "classic" : "managed", ...(early ? { confirm_not_ready: true } : {}) }, "PUT");
    if (r.ok) onSaved(r.value);
    else if (r.code === "not_ready") {
      setError("The conditions changed after you opened this page, so nothing was switched. Check them below and press the button again.");
      const now = await getJson<ManagedModeData>(ROUTE);
      if (now.ok) onSaved(now.value);
    } else if (r.status === undefined || r.code === "hub_unavailable") setError(`${failure(r)} The change may have arrived: press Refresh to see it.`);
    else setError(refusal(r));
    setSaving(false);
  };
  return (
    <section aria-labelledby="default-mode-title" className="grid max-w-3xl justify-items-start gap-2">
      <h2 id="default-mode-title" className={H2}>Default mode</h2>
      <p role="status">New projects start as {MODE_TEXT[managed.default_mode]}.</p>
      <p className="text-[13px] text-wm-muted">You can still pick the other mode in the New project form. Projects you already have do not change.</p>
      <WmButton busy={saving} onClick={() => void change()}>{isManaged ? "Switch back to Classic" : "Make AI-managed the default"}</WmButton>
      {error ? <p role="alert" className="text-md text-wm-red">{error}</p> : null}
    </section>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const money = (c: ReadinessCost) => (c.cost_per_job === null ? "no done job yet" : `$${c.cost_per_job.toFixed(2)}`);
const costSample = (c: ReadinessCost) => `${c.done_jobs} done of ${count(c.jobs, "job")}, ${c.without_cost} left out without a cost.`;

type Shown = { title: string; number: string; target: string; sample: string; rule: string; notes?: string[] };

/** One condition in words. The counting rules are those of the hub's docs/contract.md v3.118. */
function describe(c: ReadinessCondition, { done_jobs, targets: t }: ManagedMode): Shown {
  switch (c.key) {
    case "finished_work": return {
      title: "Finished work",
      number: `${count(c.projects.length, "finished project")}, ${count(done_jobs, "done job")}`,
      target: `At least ${t.projects} projects and ${t.done_jobs} done jobs`,
      sample: "All managed projects",
      rule: `Finished coding projects in managed mode with at least one done job, and the done jobs of all managed projects. An archived project counts when its end was verified. Plan jobs never count as finished jobs. Below either target: not enough data.`,
    };
    case "settled_by_pm": return {
      title: "Settled by the PM alone",
      // Rounded down: 79.5% must not read as the 80% it misses.
      number: c.ended ? `${c.settled} of ${count(c.ended, "case")} (${Math.floor((100 * c.settled) / c.ended)}%)` : "No ended case yet",
      target: `At least ${Math.round(100 * t.settled_share)}%`,
      sample: `${count(c.jobs, "closed job")} with ${count(c.ended, "ended case")}; ${count(c.open, "case")} still open`,
      rule: `The ended cases on the newest ${t.sample_jobs} closed jobs of managed projects. A case is a question, a devops or stalled flag, or a failed run. It ends when it is answered or cleared, or at the job's next retry or finish. The PM settled a question when its log has the answer to it, and an error when its log has an action on that job from the start of the case to 10 minutes after its end. A case is not settled alone when the PM asked you for help on that job or on the project's plan job meanwhile, or when it is unclear who settled it. Open cases are shown, not counted. Not enough data: under ${t.done_jobs} done managed jobs or under ${t.ended_cases} ended cases.`,
    };
    case "cost_per_job": return {
      title: "Cost per done job",
      number: `Managed${c.managed.cost_per_job === null ? ":" : ""} ${money(c.managed)}, classic${c.classic.cost_per_job === null ? ":" : ""} ${money(c.classic)}`,
      target: "Managed no higher than classic",
      sample: `Managed: ${costSample(c.managed)} Classic: ${costSample(c.classic)}`,
      rule: `The reported cost of all runs of closed jobs, failed and plan jobs included, divided by the done jobs among them. Both sides count project jobs created and closed in the last ${t.cost_days} days, the newest ${t.sample_jobs}; the classic side only in lanes that have managed jobs in the count. Jobs without a reported cost are left out. Not enough data: under ${t.done_jobs} done managed jobs, or under ${t.cost_jobs} done jobs with a cost on either side.`,
      notes: [
        "This compares averages, not equal jobs, so larger managed jobs look dearer.",
        `Run costs are deleted after ${t.cost_days} days, so this can go back to "Not enough data".`,
      ],
    };
    case "fast_fixes": return {
      title: "Fast fixes",
      number: c.merged === 1 ? "1 waits for its permanent fix" : `${c.merged} wait for their permanent fix`,
      target: "None waits",
      sample: `${c.closed} closed, ${c.open} not merged yet; apart: ${c.undone} undone, ${c.dropped} dropped`,
      rule: `All fast fixes of managed projects. A closed one has its permanent PR merged; a merged one still waits for it. Undone and dropped ones left nothing in the code. One that waits is a fail at any size. Not enough data: under ${t.done_jobs} done managed jobs and none that waits.`,
    };
  }
}

function Condition({ condition: c, managed }: { condition: ReadinessCondition; managed: ManagedMode }) {
  const s = describe(c, managed);
  const id = `condition-${c.key}`;
  return (
    <article aria-labelledby={id} className="grid min-w-0 gap-3 rounded-tile border border-wm-border bg-wm-card p-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={id} className={H2}>{s.title}</h2>
        <StatusChip {...(c.state === "not_enough_data" ? { status: "idle" } : { state: c.state === "pass" ? "done" : "failed" })} label={STATE_TEXT[c.state]} />
      </div>
      <dl className="grid gap-2">
        <Fact term="Now"><span className="font-semibold">{s.number}</span></Fact>
        <Fact term="Target">{s.target}</Fact>
        <Fact term="Sample">{s.sample}</Fact>
        {c.key === "finished_work" && c.projects.length ? (
          <Fact term="Finished projects">
            <ul>{c.projects.map((p) => <li key={p.id}><Link href={projectHref(p.id)} prefetch={false} className={LINK}>{p.title}</Link></li>)}</ul>
          </Fact>
        ) : null}
        <Fact term="How it is counted"><span className="text-wm-muted">{s.rule}</span></Fact>
      </dl>
      {s.notes?.map((n) => <p key={n} className="text-[13px] text-wm-muted">{n}</p>)}
    </article>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return <div className="grid gap-0.5"><dt className={LABEL}>{term}</dt><dd>{children}</dd></div>;
}

/** Button names as they are on the site: change them here too. */
const GUIDE = [
  ["Start a managed project", [
    "In the sidebar, choose the lane, then Projects and All projects and new.",
    "Under New project, write a title and a proposal, choose AI-managed and press Create project.",
    "When the plan is written, the project shows Plan to approve on the Overview. Read the goal, the sections and the limits there, then press Approve and start.",
  ]],
  ["Talk to its PM", [
    "On the Overview or on the project's board, press Message the PM, write and press Send. The PM answers in its next run.",
    "When the PM proposes another goal or other limits, press Save to apply them. Nothing changes without it.",
    "What only you can decide shows on the Overview under Needs you.",
  ]],
  ["Switch back", [
    "For all new projects: press Switch back to Classic on this page, under Default mode.",
    "For one project: choose Classic under Mode when you create it.",
    "A project keeps the mode it was created with. To stop a managed one, open its page and press Pause, or Archive to end it.",
  ]],
] as const;

function Guide() {
  return (
    <section aria-labelledby="guide-title" className="grid max-w-3xl gap-4">
      <h2 id="guide-title" className={H2}>How to use it</h2>
      {GUIDE.map(([title, steps]) => (
        <div key={title} className="grid gap-1">
          <h3 className="font-semibold">{title}</h3>
          <ol className="grid list-decimal gap-1 pl-5 text-wm-muted">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
        </div>
      ))}
    </section>
  );
}
