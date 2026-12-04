"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Project, ProjectSection } from "@ops-hub/client";
import type { ProjectPage } from "@/lib/ops/projects";
import { etaInputFromProject } from "@/lib/ops/project-eta";
import { PROJECT_STATUS, sectionProgress, usageRows } from "@/lib/ops/projects-shape";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { BODY, BUTTON, BUTTON_PRIMARY, DictationField, H1, INPUT, LABEL, MONO, StatusDot, postJson, shortDateTime, stateLabel } from "./bits";
import { CollapsiblePanel } from "./collapsible-panel";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { ProjectDoc } from "./project-doc";
import { ProjectEta } from "./projects-pane";
import { jobHref } from "./shell";

type Run = (path: string, body?: unknown) => Promise<boolean>;
const CHIP = `inline-flex h-6 items-center gap-1.5 rounded-tile border border-wm-border px-1.5 text-xs leading-4 ${MONO}`;
const DANGER = `${BUTTON} border-wm-red/80 text-wm-red`;
const NUM = new Intl.NumberFormat("en-US");
const EMPTY = "text-[13px] text-wm-subtle";

/** One project: proposal, estimate, doc (read-only), sections, jobs, changes and usage, with the owner's controls. */
export function ProjectPane({ initial }: { initial: ProjectPage }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { project: p, share } = initial;
  const base = `/api/ops/projects/${encodeURIComponent(p.id)}`;

  /** Runs one action, then the server render brings the new project and sidebar. */
  const run: Run = async (path, body = {}) => {
    setBusy(true);
    setError(null);
    const r = await postJson(`${base}${path}`, body);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    router.refresh();
    return true;
  };

  const { done, total } = sectionProgress(p.sections);
  const enter = useEnter();
  const panel = (i: number) => ({ className: enterCls(enter), style: stagger(i) });
  const fold = (id: string, title: string, i: number) => ({ projectId: p.id, id, title, ...panel(i) });
  return (
    <article aria-labelledby="project-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-wm-border bg-wm-panel px-4 py-2 md:min-h-14 md:px-6">
        <h1 id="project-title" className={`min-w-0 break-words text-pretty ${H1}`}>{p.title}</h1>
        <span className={CHIP}><StatusDot status={PROJECT_STATUS[p.state]} decorative />{stateLabel(p.state)}</span>
        <span className={CHIP}>{p.drive.toUpperCase()}</span>
        <EstimateBadge jobId={p.id} estimate={p.estimate} className="border border-wm-border py-0.5 text-wm-muted" />
        <ProjectEta id={p.id} input={etaInputFromProject(p)} />
        <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{p.lane} · {done}/{total} sections done</span>
      </header>

      <div className={`grid max-w-3xl min-w-0 gap-6 px-4 py-6 md:px-6 ${BODY}`}>
        {error ? <p role="alert" className="break-words rounded-tile border border-wm-red/80 bg-wm-red-dim px-3 py-2 text-[13px] text-wm-red">{error}</p> : null}
        <Controls project={p} busy={busy} run={run} {...panel(0)} />
        <CollapsiblePanel {...fold("proposal", "Proposal", 1)}>
          <p className="whitespace-pre-wrap break-words text-wm-muted">{p.proposal}</p>
          <p className={`text-xs leading-4 text-wm-subtle ${MONO}`} translate="no">{p.repos.join(" · ")}</p>
        </CollapsiblePanel>
        <CollapsiblePanel {...fold("doc", "Doc", 2)}>
          <ProjectDoc doc={p.doc} />
        </CollapsiblePanel>
        <CollapsiblePanel {...fold("sections", "Sections", 3)}>
          {p.sections.length === 0 ? <p className={EMPTY}>No sections yet: the planner writes them.</p> : null}
          <ol aria-label="Sections" className="grid gap-px overflow-hidden rounded-tile border border-wm-border bg-wm-border empty:hidden">
            {[...p.sections].sort((a, b) => a.position - b.position).map((s) => <SectionItem key={s.key} section={s} busy={busy} run={run} />)}
          </ol>
        </CollapsiblePanel>
        <CollapsiblePanel {...fold("jobs", "Project jobs", 4)}>
          {p.jobs.length === 0 ? <p className={EMPTY}>No jobs yet.</p> : null}
          <ul aria-label="Project jobs" className="grid divide-y divide-wm-border">
            {p.jobs.map((j) => (
              <li key={j.id}>
                <Link href={jobHref(j.id)} className="wm-hover flex min-h-11 flex-wrap items-center gap-x-2 rounded-tile px-1 py-2 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
                  <StatusDot state={j.state} decorative />
                  <span className="min-w-0 break-words font-medium">{j.title}</span>
                  <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{j.project_role} · {stateLabel(j.state)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {p.state === "archived" ? null : <SpawnJob base={base} repos={p.repos} />}
        </CollapsiblePanel>
        <CollapsiblePanel {...fold("changes", "Changes", 5)}>
          {p.changes.length === 0 ? <p className={EMPTY}>No changes yet.</p> : null}
          <ol aria-label="Changes" className="grid gap-2">
            {p.changes.map((c) => (
              <li key={c.seq} className="grid gap-0.5">
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{shortDateTime(c.created_at)} · {c.actor} · {c.kind}{c.section_key ? ` · ${c.section_key}` : ""}</span>
                <span className="whitespace-pre-wrap break-words">{c.text}</span>
              </li>
            ))}
          </ol>
        </CollapsiblePanel>
        <CollapsiblePanel {...fold("usage", "Usage", 6)}>
          <UsageTable project={p} />
          {share ? <p className={`text-[13px] ${share.over ? "text-wm-red" : "text-wm-muted"} ${MONO}`}>{share.text}</p> : null}
        </CollapsiblePanel>
      </div>
    </article>
  );
}

function Controls({ project: p, busy, run, className, style }: { project: Project; busy: boolean; run: Run; className: string; style: React.CSSProperties }) {
  const closed = p.state === "archived" || p.state === "done";
  return (
    <div role="group" aria-label="Project controls" className={`flex flex-wrap gap-2 ${className}`} style={style}>
      {p.state === "planning" ? <button type="button" disabled={busy} className={BUTTON_PRIMARY} onClick={() => void run("/start")}>Start project</button> : null}
      {p.state === "active" ? <button type="button" disabled={busy} className={BUTTON} onClick={() => void run("/state", { state: "paused" })}>Pause</button> : null}
      {p.state === "paused" ? <button type="button" disabled={busy} className={BUTTON} onClick={() => void run("/state", { state: "active" })}>Resume</button> : null}
      {closed ? null : p.drive === "plan" ? (
        <button type="button" disabled={busy} className={BUTTON}
          onClick={() => window.confirm(`Switch "${p.title}" to AUTO? Sections then start and merge without asking you.`) && void run("/drive", { drive: "auto" })}>Switch to AUTO</button>
      ) : (
        <button type="button" disabled={busy} className={BUTTON} onClick={() => void run("/drive", { drive: "plan" })}>Switch to PLAN</button>
      )}
      {p.state === "archived" ? null : (
        <button type="button" disabled={busy} className={DANGER}
          onClick={() => window.confirm(`Archive "${p.title}"? Its sections stop starting.`) && void run("/state", { state: "archived" })}>Archive</button>
      )}
    </div>
  );
}

function SectionItem({ section: s, busy, run }: { section: ProjectSection; busy: boolean; run: Run }) {
  const key = encodeURIComponent(s.key);
  const skippable = s.state === "failed" || s.state === "blocked" || s.state === "ready";
  return (
    <li className="grid gap-1.5 bg-wm-panel px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`text-xs leading-4 text-wm-subtle tabular-nums ${MONO}`}>{s.position + 1}.</span>
        <h3 className="min-w-0 break-words font-semibold">{s.title}</h3>
        <span className={CHIP}>{stateLabel(s.state)}</span>
        {s.tries > 0 ? <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{s.tries} tr{s.tries === 1 ? "y" : "ies"}</span> : null}
      </div>
      {s.summary ? <p className="break-words text-wm-muted">{s.summary}</p> : null}
      <p className={`text-xs leading-4 text-wm-subtle ${MONO}`} translate="no">
        {[s.repo, ...s.related_repos].join(" · ")}{s.depends_on.length ? ` · depends on ${s.depends_on.join(", ")}` : ""}
      </p>
      {s.job || s.state === "failed" || skippable ? (
        <div className="flex flex-wrap items-center gap-2">
          {s.job ? (
            <Link href={jobHref(s.job.id)} className={`${BUTTON} max-w-full`}>
              <StatusDot state={s.job.state} decorative /><span className="truncate">{s.job.title}</span>
            </Link>
          ) : null}
          {s.state === "failed" ? <button type="button" disabled={busy} className={BUTTON} onClick={() => void run(`/sections/${key}/retry`)}>Retry<span className="sr-only"> {s.title}</span></button> : null}
          {skippable ? <button type="button" disabled={busy} className={BUTTON} onClick={() => void run(`/sections/${key}/skip`)}>Skip<span className="sr-only"> {s.title}</span></button> : null}
        </div>
      ) : null}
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
        const r = await postJson(`${base}/jobs`, { title: title.trim(), prompt: prompt.trim(), idempotency_key: key, ...(repo ? { repo } : {}) });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.refresh();
        setTitle("");
        setPrompt("");
        setKey(crypto.randomUUID());
        setSent(true);
      }}>
      <h3 id="spawn-title" className="font-semibold">Spawn job</h3>
      <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
      <DictationField label="Prompt" name="prompt" value={prompt} onChange={setPrompt} rows={4} required maxLength={20_000} placeholder="What this job should do in the project…" />
      <div className="grid gap-1">
        <label htmlFor={repoId} className={LABEL}>Repo (optional)</label>
        <select id={repoId} value={repo} onChange={(e) => setRepo(e.target.value)} className={`${INPUT} !w-auto ${MONO}`}>
          <option value="">The hub picks</option>
          {repos.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy || !title.trim() || !prompt.trim()} aria-busy={busy} className={BUTTON_PRIMARY}>Spawn job</button>
        <p role="status" aria-live="polite" className="text-[13px] text-wm-muted">{sent ? "Job created." : ""}</p>
      </div>
    </form>
  );
}

function UsageTable({ project }: { project: Project }) {
  return (
    <table aria-label="Usage" className={`w-full text-left text-[13px] tabular-nums ${MONO}`}>
      <thead className="text-wm-subtle">
        <tr><th scope="col" className="py-1 font-medium">Jobs</th><th scope="col" className="py-1 font-medium">Runs</th><th scope="col" className="py-1 font-medium">Cost</th><th scope="col" className="py-1 font-medium">Tokens in / out</th></tr>
      </thead>
      <tbody>
        {usageRows(project).map((r) => (
          <tr key={r.label} className="border-t border-wm-border">
            <th scope="row" className="py-1.5 pr-3 font-normal">{r.label}</th>
            <td className="py-1.5 pr-3">{r.usage.runs}</td>
            <td className="py-1.5 pr-3">${r.usage.cost_usd.toFixed(2)}</td>
            <td className="py-1.5">{NUM.format(r.usage.input_tokens)} / {NUM.format(r.usage.output_tokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
