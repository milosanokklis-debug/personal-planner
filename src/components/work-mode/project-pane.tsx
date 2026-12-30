"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Project, ProjectSection } from "@ops-hub/client";
import type { ProjectPage } from "@/lib/ops/projects";
import type { Estimate } from "@/lib/ops/estimate";
import { NORMAL } from "@/lib/ops/priority";
import { PROJECT_STATUS, doneGate, hubDayTime, needsYou, nextSection, projectJobCount, projectProgress, runningJobs, sectionParts, stepEntries, usageRows } from "@/lib/ops/projects-shape";
import { waitsForReview } from "@/lib/ops/plan-approval";
import { isClosed } from "@/lib/ops/work-mode-stats";
import { safeHref } from "@/lib/ops/labels";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { BODY, H1, LABEL, LinkedText, MONO, StatusDot, postJson, stateLabel } from "./bits";
import { When, useZone } from "./display";
import { StackedBar } from "./charts";
import { JobMark } from "./checked-mark";
import { DictationField, PriorityField, StatusChip, WmButton, WmSelect } from "./controls";
import { CollapsiblePanel } from "./collapsible-panel";
import { JobEta, ProjectEta } from "./eta";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { PlanApprovalLink } from "./plan-approval";
import { ProjectConsole } from "./project-console";
import { ProjectDoc } from "./project-doc";
import { ProjectSchedules } from "./project-schedules";
import { LabelChip, LabelPicker } from "./project-label";
import { ShowClosedToggle } from "./projects-pane";
import { jobHref } from "./shell";

type Run = (path: string, body?: unknown) => Promise<boolean>;
const actionKey = (path: string, body: unknown = {}) => `${path} ${JSON.stringify(body)}`;
const CHIP = `inline-flex h-6 items-center gap-1.5 rounded-tile border border-wm-border px-1.5 text-xs leading-4 ${MONO}`;
const NUM = new Intl.NumberFormat("en-US");
const EMPTY = "text-[13px] text-wm-subtle";

/** One project: proposal, estimate, doc (read-only), sections, jobs, changes and usage, with the owner's controls. A
 * workspace (hub v3.76) shows its console, jobs and log only: no sections, Start or drive. */
export function ProjectPane({ initial, justClosed = false }: { initial: ProjectPage; justClosed?: boolean }) {
  const zone = useZone();
  const router = useRouter();
  const [pending, setPending] = React.useState<string | null>(null);
  const busy = pending !== null;
  const [error, setError] = React.useState<string | null>(null);
  const { project: p, share, schedules } = initial;
  const base = `/api/ops/projects/${encodeURIComponent(p.id)}`;

  /** Runs one action, then the server render brings the new project and sidebar. */
  const run: Run = async (path, body = {}) => {
    setPending(actionKey(path, body));
    setError(null);
    const r = await postJson(`${base}${path}`, body);
    setPending(null);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    router.refresh();
    return true;
  };

  const { done, total } = projectProgress(p);
  const jobCount = projectJobCount(p);
  const enter = useEnter();
  const panel = (i: number) => ({ className: enterCls(enter), style: stagger(i) });
  const fold = (id: string, title: string, i: number, defaultOpen = true) => ({ projectId: p.id, id, title, defaultOpen, ...panel(i) });
  const sections = [...p.sections].sort((a, b) => a.position - b.position);
  const [showClosed, setShowClosed] = React.useState(false);
  const [showFinished, setShowFinished] = React.useState(false);
  const steps = stepEntries(p, showFinished);
  const running = runningJobs(p);
  const gate = doneGate(p, zone);
  const allOwnJobs = p.jobs.filter((j) => !p.sections.some((s) => s.job?.id === j.id));
  const ownJobs = showClosed ? allOwnJobs : allOwnJobs.filter((j) => !isClosed(j));
  const estimates = new Map(p.jobs.map((j) => [j.id, j.estimate]));
  const canStart = p.state === "planning" || p.state === "active" || p.state === "paused";
  const pickable = (s: ProjectSection) => canStart && s.state === "ready" && !s.job && !s.start_requested_at;
  const [picked, setPicked] = React.useState<string[]>([]);
  const keys = sections.filter((s) => pickable(s) && picked.includes(s.key)).map((s) => s.key);
  const pick = (key: string, on: boolean) => setPicked((cur) => (on ? [...cur, key] : cur.filter((k) => k !== key)));
  const coding = p.kind !== "workspace";
  const needs = needsYou(p);
  const next = canStart ? nextSection(p.sections) : null;
  const repeat = (schedules ?? []).filter((r) => !r.ended_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0];
  const act = (path: string, body: unknown = {}) => ({ disabled: busy, busy: pending === actionKey(path, body), onClick: () => void run(path, body) });
  const stateAction = STATE_ACTION[p.state];
  return (
    <article aria-labelledby="project-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-wm-border bg-wm-panel px-4 py-2 md:min-h-14 md:px-6">
        <h1 id="project-title" title={p.title} className={`line-clamp-3 min-w-0 break-words text-pretty ${H1}`}>{p.title}</h1>
        <StatusChip status={PROJECT_STATUS[p.state]} label={stateLabel(p.state)} />
        <LabelChip label={p.label} />
        <LabelPicker id={p.id} title={p.title} label={p.label} />
        {coding ? (
          <>
            {p.sections.length ? <span className="w-24 shrink-0"><StackedBar label="Sections" parts={sectionParts(p.sections)} legend={false} /></span> : null}
            <span className={`text-sm leading-4 text-wm-muted tabular-nums ${MONO}`}>{done}/{total} done</span>
            {waitsForReview(p) ? <PlanApprovalLink id={p.id} /> : stateAction ? <WmButton variant={p.state === "planning" ? "primary" : "secondary"} {...act(stateAction.path, stateAction.body)}>{stateAction.label}</WmButton> : null}
          </>
        ) : null}
        <ProjectEta id={p.id} state={p.state} full />
        <div data-testid="project-meta" className={`flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4 text-wm-subtle ${MONO}`}>
          {coding ? (
            <>
              <span className={CHIP}>{p.drive.toUpperCase()}</span>
              {gate ? <span className={CHIP}>{gate}</span> : null}
              <EstimateBadge jobId={p.id} estimate={p.estimate} className="border border-wm-border py-0.5 text-wm-muted" />
            </>
          ) : null}
          <span>{p.lane}{coding ? "" : " · workspace"} · {jobCount.done}/{jobCount.total} jobs done</span>
        </div>
        {justClosed ? <p role="status" className="basis-full text-md text-wm-green">Project closed.</p> : null}
      </header>
      {running.length || needs.length || next || repeat || share?.until ? (
        <section aria-label="Now" className="grid gap-1 border-b border-wm-border bg-wm-panel px-4 py-2 md:px-6">
          {share?.until ? <p className="text-[13px] text-wm-red">Project jobs are on hold until <When at={share.until * 1000} style="week" named /></p> : null}
          {running.length ? (
            <ul aria-label="Running jobs" className="flex flex-col divide-y divide-wm-border">
              {running.map((j) => (
                <li key={j.id}>
                  <Link href={jobHref(j.id)} className="wm-hover flex min-h-11 flex-wrap items-center gap-x-2 rounded-tile px-1 py-2 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
                    <StatusDot state={j.state} decorative />
                    <span title={j.title} className="min-w-0 flex-1 truncate font-medium">{j.title}</span>
                    <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(j.state)}</span>
                    <JobEta id={j.id} state={j.state} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {needs.length ? (
            <div className="grid gap-1">
              <span className={`text-xs leading-4 text-wm-amber ${MONO}`}>Needs you</span>
              <ul aria-label="Needs you" className="grid gap-1">
                {needs.map((n) => n.kind === "section" ? (
                  <li key={n.section.key} className="flex min-h-11 flex-wrap items-center gap-x-2 px-1">
                    <StatusDot state="failed" decorative />
                    <span className="min-w-0 flex-1 truncate font-medium" title={n.section.title}>{n.section.title} · failed</span>
                    <WmButton aria-label={`Retry ${n.section.title}`} {...act(`/sections/${encodeURIComponent(n.section.key)}/retry`)}>Retry</WmButton>
                  </li>
                ) : (
                  <li key={n.job.id}>
                    <Link href={jobHref(n.job.id)} className="wm-hover flex min-h-11 flex-wrap items-center gap-x-2 rounded-tile px-1 py-2 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
                      <StatusDot state={n.job.state} decorative />
                      <span title={n.job.title} className="min-w-0 flex-1 truncate font-medium">{n.job.title} · {stateLabel(n.job.state)}</span>
                      <JobEta id={n.job.id} state={n.job.state} />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {next ? (
            <div className="flex min-h-11 flex-wrap items-center gap-x-2 px-1">
              <span className="min-w-0 flex-1 truncate" title={next.title}>Next step: {next.title}</span>
              <WmButton aria-label={`Start ${next.title}`} {...act("/sections/start", { keys: [next.key] })}>Start</WmButton>
            </div>
          ) : null}
          {repeat ? <p className="px-1 text-[13px] text-wm-muted">{`Next repeat: ${repeat.title} ${hubDayTime(repeat.next_run_at)}`}</p> : null}
        </section>
      ) : null}

      <div className={`grid min-w-0 items-start gap-6 px-4 py-6 md:px-6 lg:grid-cols-[minmax(0,48rem)_22rem] ${BODY}`}>
        <div className="grid min-w-0 gap-6">
          {error ? <p role="alert" className="break-words rounded-tile border border-wm-red/80 bg-wm-red-dim px-3 py-2 text-md text-wm-red">{error}</p> : null}
          <ProjectConsole projectId={p.id} lane={p.lane} />
          {coding ? (
            <>
              <CollapsiblePanel {...fold("proposal", "Proposal", 1, false)}>
                <p className="whitespace-pre-wrap break-words text-wm-muted">{p.proposal}</p>
                <p className={`text-xs leading-4 text-wm-subtle ${MONO}`} translate="no">{p.repos.join(" · ")}</p>
              </CollapsiblePanel>
              <CollapsiblePanel {...fold("doc", "Doc", 2, false)}>
                <ProjectDoc doc={p.doc} />
              </CollapsiblePanel>
            </>
          ) : null}
          <CollapsiblePanel {...fold("jobs", "Project jobs", 4)}>
            <ShowClosedToggle checked={showClosed} onChange={setShowClosed} />
            {ownJobs.length === 0 ? <p className={EMPTY}>{allOwnJobs.length === 0 ? "No jobs yet." : "No open jobs."}</p> : null}
            <ul aria-label="Project jobs" className="grid divide-y divide-wm-border">
              {ownJobs.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-x-2">
                  <Link href={jobHref(j.id)} className="wm-hover flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-tile px-1 py-2 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
                    <StatusDot state={j.state} decorative />
                    <span title={j.title} className="min-w-0 flex-1 truncate font-medium">{j.title}</span>
                    <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{j.project_role} · {stateLabel(j.state)}</span>
                    <JobMark job={j} compact />
                    <JobEta id={j.id} state={j.state} />
                  </Link>
                  <PrLinks job={j} />
                </li>
              ))}
            </ul>
            {p.state === "archived" ? null : <SpawnJob base={base} repos={p.repos} />}
          </CollapsiblePanel>
          {coding ? (
            <CollapsiblePanel {...fold("repeats", "Repeating jobs", 5)}>
              {schedules ? <ProjectSchedules projectId={p.id} closed={p.state === "done" || p.state === "archived"} schedules={schedules} />
                : <p className="text-[13px] text-wm-subtle">Repeating jobs did not load. Reload to try again.</p>}
            </CollapsiblePanel>
          ) : null}
          <CollapsiblePanel {...fold("changes", coding ? "Changes" : "Log", 5, !coding)}>
            {p.changes.length === 0 ? <p className={EMPTY}>No changes yet.</p> : null}
            <ol aria-label="Changes" className="grid gap-2">
              {p.changes.map((c) => (
                <li key={c.seq} className="grid gap-0.5">
                  <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}><When at={c.created_at} /> · {c.actor} · {c.kind}{c.section_key ? ` · ${c.section_key}` : ""}</span>
                  <span className="whitespace-pre-wrap break-words"><LinkedText text={c.text} /></span>
                </li>
              ))}
            </ol>
          </CollapsiblePanel>
          <CollapsiblePanel {...fold("usage", "Usage", 6, false)}>
            <UsageTable project={p} />
            {p.usage_incomplete ? <p className="text-[13px] text-wm-muted">Earlier runs of this project were deleted before their cost was kept. The real total is higher.</p> : null}
            {share ? <p className={`text-[13px] ${share.over ? "text-wm-red" : "text-wm-muted"} ${MONO}`}>{share.text}</p> : null}
          </CollapsiblePanel>
          {coding ? <MoreActions project={p} act={act} {...panel(0)} /> : null}
        </div>
        {coding ? <div data-testid="project-side" className="grid min-w-0 gap-6">
          <CollapsiblePanel {...fold("sections", "Sections", 3)}>
            {p.sections.length === 0 ? <p className={EMPTY}>No sections yet: the planner writes them.</p> : null}
            {sections.some(pickable) ? (
              <div className="flex flex-wrap items-center gap-2">
                <WmButton variant="primary" disabled={busy || keys.length === 0} busy={pending === actionKey("/sections/start", { keys })}
                  onClick={async () => (await run("/sections/start", { keys })) && setPicked([])}>Start selected ({keys.length})</WmButton>
                <span className="text-[13px] text-wm-subtle">Build limits queue the extra jobs.</span>
              </div>
            ) : null}
            <ShowClosedToggle label="Show finished" checked={showFinished} onChange={setShowFinished} />
            <ol aria-label="Sections" className="grid gap-px overflow-hidden rounded-tile border border-wm-border bg-wm-border empty:hidden">
              {steps.map((e) => e.kind === "job" ? <StepJob key={e.key} job={e.job} sectionKey={e.sectionKey} /> : (
                <SectionItem key={e.key} section={e.section} estimate={e.section.job ? estimates.get(e.section.job.id) : undefined} pending={pending} run={run}
                  picked={pickable(e.section) ? picked.includes(e.section.key) : undefined} onPick={(on) => pick(e.section.key, on)} />
              ))}
            </ol>
          </CollapsiblePanel>
        </div> : null}
      </div>
    </article>
  );
}

/** The one-click state step in the header; Archive and the drive switch stay in More actions behind a confirm. */
const STATE_ACTION: Partial<Record<Project["state"], { label: string; path: string; body: unknown }>> = {
  planning: { label: "Start project", path: "/start", body: {} },
  active: { label: "Pause", path: "/state", body: { state: "paused" } },
  paused: { label: "Resume", path: "/state", body: { state: "active" } },
};

type Act = (path: string, body?: unknown) => { disabled: boolean; busy: boolean; onClick: () => void };

function MoreActions({ project: p, act, className, style }: { project: Project; act: Act; className: string; style: React.CSSProperties }) {
  const closed = p.state === "archived" || p.state === "done";
  const confirmed = (text: string, a: ReturnType<Act>) => ({ ...a, onClick: () => window.confirm(text) && a.onClick() });
  return (
    <div role="group" aria-label="More actions" className={`flex flex-wrap gap-2 ${className}`} style={style}>
      {closed ? null : p.drive === "plan" ? (
        <WmButton {...confirmed(`Switch "${p.title}" to AUTO? Sections then start and merge without asking you.`, act("/drive", { drive: "auto" }))}>Switch to AUTO</WmButton>
      ) : (
        <WmButton {...act("/drive", { drive: "plan" })}>Switch to PLAN</WmButton>
      )}
      {p.state === "archived" ? null : (
        <WmButton variant="danger" {...confirmed(`Archive "${p.title}"? Its sections stop starting.`, act("/state", { state: "archived" }))}>Archive</WmButton>
      )}
    </div>
  );
}

function SectionItem({ section: s, estimate, pending, run, picked, onPick }: {
  section: ProjectSection; estimate: Estimate | null | undefined; pending: string | null; run: Run; picked: boolean | undefined; onPick: (on: boolean) => void;
}) {
  const key = encodeURIComponent(s.key);
  const skippable = s.state === "failed" || s.state === "blocked" || s.state === "ready";
  const [open, setOpen] = React.useState(false);
  const detailsId = React.useId();
  const busy = pending !== null;
  return (
    <li data-selected={picked || undefined} className="grid gap-1.5 bg-wm-panel px-3 py-2 data-selected:bg-wm-lane-dim">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {picked === undefined ? null : (
          // raw: a native checkbox; WmInput is for text entry
          <input type="checkbox" checked={picked} disabled={busy} aria-label={`Select ${s.title}`} onChange={(e) => onPick(e.target.checked)}
            className="size-4 accent-wm-blue focus-visible:outline-2 focus-visible:outline-wm-blue" />
        )}
        <span className={`text-xs leading-4 text-wm-subtle tabular-nums ${MONO}`}>{s.position + 1}.</span>
        <h3 className="min-w-0 break-words font-semibold">{s.title}</h3>
        <span className={CHIP}>{stateLabel(s.state)}</span>
        {s.start_requested_at ? <span className={CHIP}>starts together</span> : null}
        {s.tries > 0 ? <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{s.tries} tr{s.tries === 1 ? "y" : "ies"}</span> : null}
        {picked === undefined ? null : (
          <WmButton aria-label={`Start ${s.title}`} disabled={busy} busy={pending === actionKey("/sections/start", { keys: [s.key] })}
            onClick={() => void run("/sections/start", { keys: [s.key] })} className="ml-auto">Start</WmButton>
        )}
        <WmButton aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)} className={picked === undefined ? "ml-auto" : ""}>
          {open ? "Hide" : "Details"}<span className="sr-only"> {s.title}</span>
        </WmButton>
      </div>
      {s.job ? <JobEta id={s.job.id} state={s.job.state} /> : null}
      {open ? (
        <div id={detailsId} className="grid gap-1.5">
          {s.summary ? <p className="break-words text-wm-muted">{s.summary}</p> : null}
          <p className={`text-xs leading-4 text-wm-subtle ${MONO}`} translate="no">
            {[s.repo, ...s.related_repos].join(" · ")}{s.depends_on.length ? ` · depends on ${s.depends_on.join(", ")}` : ""}
          </p>
          {s.job ? (
            <Link href={jobHref(s.job.id)} className="wm-hover ml-1 flex min-h-11 flex-wrap items-center gap-x-2 rounded-tile border-l-2 border-wm-border-strong py-1.5 pr-1 pl-3 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
              <StatusDot state={s.job.state} decorative />
              <span title={s.job.title} className="min-w-0 flex-1 truncate font-medium">{s.job.title}</span>
              <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(s.job.state)}</span>
              <JobMark job={s.job} compact />
              <EstimateBadge jobId={s.job.id} estimate={estimate} className="border border-wm-border py-0.5 text-wm-muted" />
            </Link>
          ) : null}
        </div>
      ) : null}
      {skippable ? (
        <div className="flex flex-wrap items-center gap-2">
          {s.state === "failed" ? <WmButton disabled={busy} busy={pending === actionKey(`/sections/${key}/retry`)} onClick={() => void run(`/sections/${key}/retry`)}>Retry<span className="sr-only"> {s.title}</span></WmButton> : null}
          <WmButton disabled={busy} busy={pending === actionKey(`/sections/${key}/skip`)} onClick={() => void run(`/sections/${key}/skip`)}>Skip<span className="sr-only"> {s.title}</span></WmButton>
        </div>
      ) : null}
    </li>
  );
}

/** A job's PR links, one per repo (`pr_urls` when the hub sends them, else `pr_url`), each opening the PR. */
function PrLinks({ job: j }: { job: Project["jobs"][number] & { pr_urls?: string[] } }) {
  const urls = (j.pr_urls?.length ? j.pr_urls : [j.pr_url]).map(safeHref).filter((u): u is string => !!u);
  return urls.map((u, i) => (
    <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="wm-hover inline-flex min-h-11 items-center rounded-tile px-1 text-xs leading-4 text-wm-blue hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
      {urls.length > 1 ? `PR ${i + 1}` : "PR"}<span className="sr-only"> for {j.title}</span>
    </a>
  ));
}

function StepJob({ job: j, sectionKey }: { job: Project["jobs"][number]; sectionKey: string | null }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 bg-wm-panel px-3">
      <Link href={jobHref(j.id)} className="wm-hover flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-tile py-2 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
        <StatusDot state={j.state} decorative />
        <span title={j.title} className="min-w-0 flex-1 truncate font-medium">{j.title}</span>
        <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(j.state)}</span>
        <JobMark job={j} compact />
        <JobEta id={j.id} state={j.state} />
      </Link>
      {sectionKey ? <span className={CHIP} translate="no">{sectionKey}</span> : null}
      <PrLinks job={j} />
    </li>
  );
}

/** Its own request and error, so a failure shows next to the form, not at the top of the page. */
function SpawnJob({ base, repos }: { base: string; repos: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [prompt, setPrompt] = React.useState("");
  const [repo, setRepo] = React.useState("");
  const [priority, setPriority] = React.useState(NORMAL);
  const [sent, setSent] = React.useState(false);
  // One key per filled-in form, so a double submit makes one job; a new one after each success.
  const [key, setKey] = React.useState(() => crypto.randomUUID());
  const repoId = React.useId();
  return (
    <form aria-labelledby="spawn-title" className="mt-2 grid gap-3 rounded-tile border border-wm-border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSent(false);
        setError(null);
        setBusy(true);
        const r = await postJson(`${base}/jobs`, { title: title.trim(), prompt: prompt.trim(), priority, idempotency_key: key, ...(repo ? { repo } : {}) });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.refresh();
        setTitle("");
        setPrompt("");
        setPriority(NORMAL);
        setKey(crypto.randomUUID());
        setSent(true);
      }}>
      <h3 id="spawn-title" className="font-semibold">Spawn job</h3>
      <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
      <DictationField label="Prompt" name="prompt" value={prompt} onChange={setPrompt} rows={4} required maxLength={20_000} placeholder="What this job should do in the project…" />
      <PriorityField value={priority} onChange={setPriority} />
      <div className="grid gap-1">
        <label htmlFor={repoId} className={LABEL}>Repo (optional)</label>
        <WmSelect id={repoId} value={repo} onChange={(e) => setRepo(e.target.value)} className={`w-auto ${MONO}`}>
          <option value="">The hub picks</option>
          {repos.map((r) => <option key={r} value={r}>{r}</option>)}
        </WmSelect>
      </div>
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <WmButton type="submit" variant="primary" disabled={!title.trim() || !prompt.trim()} busy={busy}>Spawn job</WmButton>
        <p role="status" aria-live="polite" className="text-[13px] text-wm-muted">{sent ? "Job created." : ""}</p>
      </div>
    </form>
  );
}

function UsageTable({ project }: { project: Project }) {
  return (
    <table aria-label="Usage" className={`w-full text-left text-[13px] tabular-nums ${MONO}`}>
      <thead className="text-wm-subtle">
        <tr><th scope="col" className="py-1 pr-3 font-medium">Jobs</th><th scope="col" className="py-1 pr-3 font-medium">Runs</th><th scope="col" className="py-1 pr-3 font-medium">Cost (USD)</th><th scope="col" className="py-1 font-medium">Tokens in / out</th></tr>
      </thead>
      <tbody>
        {usageRows(project).map((r) => (
          <tr key={r.label} className="border-t border-wm-border">
            <th scope="row" className="py-1.5 pr-3 font-normal">{r.label}</th>
            <td className="py-1.5 pr-3">{r.usage.runs}</td>
            <td className="py-1.5 pr-3">
              ${r.usage.cost_usd.toFixed(2)}
              {r.noCost ? <span className="block text-xs text-wm-muted">{r.noCost}</span> : null}
            </td>
            <td className="py-1.5">{NUM.format(r.usage.input_tokens)} / {NUM.format(r.usage.output_tokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
