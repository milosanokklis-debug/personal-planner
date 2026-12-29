"use client";

import * as React from "react";
import type { Priority } from "@ops-hub/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, MessageSquareText } from "lucide-react";
import { parseDirection } from "@/lib/ops/art-direction";
import { PRIORITIES } from "@/lib/ops/kanban-shape";
import { PLAN_OPEN_STATES, type JobView } from "@/lib/ops/work-mode-board";
import { NO_REPO, isClosed } from "@/lib/ops/work-mode-stats";
import { ChatImages } from "@/components/attachments/chat-images";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { JobProofs } from "@/components/ops/job-proofs";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { etaLabel } from "@/lib/ops/estimate";
import { BODY, DriveField, H1, LABEL, MONO, Section, postJson, shortDateTime } from "./bits";
import { BranchRepairs } from "./branch-repair";
import { CheckedMark } from "./checked-mark";
import { DictationField, StatusChip, WmButton, WmSelect } from "./controls";
import { DirectionOptions } from "./direction-options";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { JobCheck, useJobCheck } from "./job-check";
import { JobChatPane } from "./job-chat-pane";
import { PlanApprovalLink } from "./plan-approval";
import { ProjectDoc } from "./project-doc";
import { repoHref } from "./shell";
import { usePriorityWrites } from "./use-kanban";

const POLL_MS = 10_000;

/** A PR's number, with its repo when the job has more than one. */
const prName = (url: string, withRepo: boolean) => {
  const [repo, , number] = url.split("/").slice(-3);
  return withRepo ? `${repo} ${number}` : number;
};
const asksRepair = (job: JobView) => job.flags.some((f) => /#(branch-repair|ref-deletion)$/.test(f.href ?? ""));
const directionOf = (q: JobView["questions"][number]) => parseDirection(q.text, q.imageIds ?? []);

/**
 * One job: state, progress log, PR and issue links, flags, questions with inline answers, and the actions its state
 * allows. "Ask the console about this" opens the lane console with the job reference in the composer.
 */
export function JobPane({ initial, repairs = [], isOwner = false }: { initial: JobView; repairs?: React.ComponentProps<typeof BranchRepairs>["repairs"]; isOwner?: boolean }) {
  const router = useRouter();
  const [job, setJob] = React.useState(initial);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<string | null>(null);
  const busy = pending !== null;
  // A new server render (router.refresh) brings a new job: show it.
  const [prev, setPrev] = React.useState(initial);
  if (initial !== prev) {
    setPrev(initial);
    setJob(initial);
  }

  /** The priority the owner chose, until a read that started after the change has it. */
  const [chosen, setChosen] = React.useState<Priority | null>(null);
  const priority = chosen ?? job.priority;
  const { refusal, watch, setPriority } = usePriorityWrites((_, p) => setChosen(p));
  const changePriority = async (from: Priority, to: Priority) => {
    // The server render keeps the new one for the browser's Back.
    if (await setPriority({ id: job.id, title: job.title, priority: from }, to)) router.refresh();
  };

  useVisiblePoll(async () => {
    const overlapped = watch();
    const res = await fetch(`/api/ops/console/jobs/${encodeURIComponent(initial.id)}`);
    if (!res.ok) return false;
    const next = (await res.json()) as JobView;
    // The server render brings the cards of a repair filed since.
    if (asksRepair(next) && !asksRepair(job)) router.refresh();
    setJob(next);
    if (!overlapped()) setChosen(null);
    return true;
  }, POLL_MS);

  const check = useJobCheck(job);

  /** Runs one action, then refreshes this job and the sidebar. */
  async function run(url: string, body: unknown = {}): Promise<boolean> {
    setPending(url);
    setError(null);
    const r = await postJson(url, body);
    setPending(null);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    // The server render brings the new job and sidebar; JobPane takes the new `initial`.
    router.refresh();
    return true;
  }

  const editable = priority !== null && !isClosed(job);
  const id = encodeURIComponent(job.id);
  const startUrl = job.startProject ? `/api/ops/projects/${encodeURIComponent(job.startProject.projectId)}/start` : null;
  const open = job.questions.filter((q) => q.answer === null);
  const answered = job.questions.filter((q) => q.answer !== null);
  const enter = useEnter();
  const eta = etaLabel({ state: job.state, estimate: job.estimate ?? null, progress: job.progress }, new Date());
  const panel = (i: number) => ({ className: enterCls(enter), style: stagger(i) });
  return (
    <article aria-labelledby="job-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-wm-border bg-wm-panel px-4 py-2 md:min-h-14 md:px-6">
        {job.repo === NO_REPO ? <span className={`text-sm leading-4 text-wm-muted ${MONO}`}>{job.repo}</span> : (
          <Link href={repoHref(job.repo, job.lane)} translate="no"
            className={`wm-hover rounded-tile text-sm leading-4 break-all text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue ${MONO}`}>{job.repo}</Link>
        )}
        <span aria-hidden className="text-wm-subtle">/</span>
        <h1 id="job-title" title={job.title} className={`line-clamp-3 min-w-0 break-words text-pretty ${H1}`}>{job.title}</h1>
        <StatusChip state={job.state} />
        {check?.view?.checked ? <CheckedMark /> : null}
        <EstimateBadge jobId={job.id} estimate={job.estimate} className="border border-wm-border py-0.5 text-wm-muted" />
        {eta ? <span data-testid={`eta-${job.id}`} className={`text-sm leading-4 text-wm-muted ${MONO}`}>{eta}</span> : null}
        {job.step ? <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>step {job.step.step} of {job.step.of}</span> : null}
        {job.requestedAgent ? <span className={`text-sm leading-4 text-wm-muted ${MONO}`}>Requested agent: <span translate="no">{job.requestedAgent}</span></span> : null}
        <WmButton asChild className="ml-auto">
          <Link href={`/ops/work-mode/console?lane=${job.lane}&about=${id}`}>
            <MessageSquareText aria-hidden className="size-3" /> Ask the console about this
          </Link>
        </WmButton>
      </header>

      <div className={`grid max-w-6xl min-w-0 gap-6 px-4 py-6 *:not-has-data-wide:max-w-3xl md:px-6 ${BODY}`}>
        {error ? <p role="alert" className="break-words rounded-tile border border-wm-red/80 bg-wm-red-dim px-3 py-2 text-md text-wm-red">{error}</p> : null}

        {refusal ? <p role="alert" className="break-words rounded-tile border border-wm-red/80 bg-wm-red-dim px-3 py-2 text-md text-wm-red">{refusal}</p> : null}

        {job.flags.length || job.prUrls.length || editable ? (
          <div style={stagger(0)} className={`flex flex-wrap items-center gap-2 ${enterCls(enter)}`}>
            {editable ? (
              <label className="flex items-center gap-2">
                <span className={LABEL}>Priority</span>
                <WmSelect value={priority} onChange={(e) => void changePriority(priority, Number(e.target.value) as Priority)} className="w-auto">
                  {PRIORITIES.map((p) => <option key={p} value={p}>P{p}</option>)}
                </WmSelect>
              </label>
            ) : null}
            {job.prUrls.map((url) => (
              <WmButton key={url} asChild>
                <a href={url} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden className="size-3" /> PR {prName(url, job.prUrls.length > 1)}<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </WmButton>
            ))}
            {job.flags.map((f) => (
              <span key={f.kind} className={`rounded-tile px-2 py-0.5 text-xs leading-4 ${MONO} ${f.kind === "helpmee" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>
                {f.href ? <Link href={f.href} className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wm-blue">{`${f.kind} — ${f.reason}`}</Link> : `${f.kind} — ${f.reason}`}
              </span>
            ))}
          </div>
        ) : null}

        <BranchRepairs repairs={repairs} isOwner={isOwner} />

        {check ? <JobCheck lane={job.lane} check={check} {...panel(0)} /> : null}

        {job.plan?.drive === "plan" ? <JobChatPane jobId={job.id} state={job.state} canChat={job.plan.canChat} /> : null}

        {job.plan ? <PlanControls job={job} plan={job.plan} busy={busy} run={run} /> : null}

        {job.startProject ? (
          <Section title="Project plan" {...panel(1)}>
            <p className="text-wm-muted">The plan is stored. Starting the project begins its first section and closes this planning job.</p>
            <div>
              {job.startProject.managed ? <PlanApprovalLink id={job.startProject.projectId} /> : (
                <WmButton variant="primary" disabled={busy} busy={pending === startUrl}
                  onClick={() => void run(startUrl!)}>Start project</WmButton>
              )}
            </div>
          </Section>
        ) : null}

        <Section title={open.length ? `Questions (${open.length})` : "Questions"} {...panel(1)}>
          {open.length ? (
            <ul className="grid gap-3">
              {open.map((q) => (
                <li key={q.id}>
                  <AnswerBox question={q} disabled={busy} onAnswer={(a) => run(`/api/ops/questions/${encodeURIComponent(q.id)}/answer`, { answer: a })} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-md text-wm-subtle">No open questions.</p>
          )}
        </Section>

        {job.state === "awaiting_approval" ? <Handoff job={job} {...panel(2)} /> : null}

        <Actions job={job} pending={pending} run={run} {...panel(2)} />

        {job.state !== "awaiting_approval" ? <Handoff job={job} {...panel(2)} /> : null}

        <Section title="Progress" {...panel(3)}>
          {job.progress.length ? (
            <ol className="grid gap-1.5 border-l border-wm-border pl-3">
              {job.progress.map((p) => (
                <li key={p.id} className="grid gap-0.5">
                  <div className={`flex flex-wrap items-baseline gap-x-2 text-sm leading-5 text-wm-subtle ${MONO}`}>
                    <time dateTime={p.at}>{shortDateTime(p.at)}</time>
                    <span>{p.actor}</span>
                    {p.step != null && p.of != null ? <span>step {p.step}/{p.of}</span> : null}
                    {p.issueUrl ? <a href={p.issueUrl} target="_blank" rel="noreferrer" className="text-wm-blue underline underline-offset-2">issue</a> : null}
                    {p.prUrl ? <a href={p.prUrl} target="_blank" rel="noreferrer" className="text-wm-blue underline underline-offset-2">pull request</a> : null}
                  </div>
                  <p className="break-words whitespace-pre-wrap">{p.text}</p>
                  <ChatImages images={p.images} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] text-wm-subtle">No progress yet.</p>
          )}
        </Section>

        {job.handoff && !PLAN_OPEN_STATES.includes(job.state) ? <JobProofs jobId={job.id} activity={job.lastActivity} /> : null}

        {answered.length ? (
          <Section title="Answered" {...panel(4)}>
            <ul className="grid gap-2">
              {answered.map((q) => (
                <li key={q.id} className="grid gap-0.5">
                  <QuestionBody question={q} className="text-wm-muted" />
                  <p className={`font-wm-mono text-[13px] leading-5 font-stretch-[87.5%] break-words`}><span aria-hidden className="text-wm-green">✓</span> {q.answer} <span className="text-wm-subtle">{q.answered_by ? `— ${q.answered_by}` : ""}</span></p>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <details style={stagger(5)} className={`rounded-tile border border-wm-border ${enterCls(enter)}`}>
          <summary className="wm-hover cursor-pointer rounded-tile px-3 py-1.5 text-[13px] leading-5 font-medium text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">{job.brief ? "Brief and description" : "Description"}</summary>
          <div className="grid gap-3 border-t border-wm-border p-3">
            {job.brief ? <p className="break-words whitespace-pre-wrap">{job.brief}</p> : null}
            <p className="break-words whitespace-pre-wrap text-wm-muted">{job.prompt}</p>
            {job.note ? <p className="text-[13px] leading-5 text-wm-subtle">Note: {job.note}</p> : null}
          </div>
        </details>
      </div>
    </article>
  );
}

function QuestionBody({ question, className = "", disabled, onPick }: {
  question: JobView["questions"][number]; className?: string; disabled?: boolean; onPick?: (answer: string) => void;
}) {
  const direction = directionOf(question);
  if (!direction) {
    return (
      <>
        <p className={`break-words whitespace-pre-wrap ${className}`}>
          {question.audience === "steven" && question.answer === null ? <span className={`mr-2 text-xs text-wm-subtle ${MONO}`}>for steven</span> : null}
          {question.text}
        </p>
        <ChatImages images={question.images} />
      </>
    );
  }
  return (
    <div className={`grid gap-2 ${className}`}>
      <p className={`text-xs text-wm-subtle ${MONO}`}>Art direction, round {direction.round}</p>
      <p className="break-words">{direction.question}</p>
      <DirectionOptions direction={direction} images={question.images} disabled={disabled} onPick={onPick} />
    </div>
  );
}

function AnswerBox({ question, disabled, onAnswer }: { question: JobView["questions"][number]; disabled: boolean; onAnswer: (a: string) => Promise<boolean> }) {
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const direction = directionOf(question);
  async function send(answer: string) {
    setSending(true);
    const ok = await onAnswer(answer);
    if (ok) setText("");
    else setSending(false);
  }
  return (
    <form
      className="grid gap-2 rounded-tile border border-wm-amber/60 bg-wm-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) void send(text.trim());
      }}
    >
      <QuestionBody question={question} disabled={disabled || sending} onPick={(a) => void send(a)} />
      <DictationField label={`Answer: ${direction?.question ?? question.text}`} hideLabel value={text} onChange={setText} rows={2} maxLength={10_000} name="answer" placeholder={direction ? "Or say what to change, for a new round…" : "Type or dictate the answer…"} />
      <div>
        <WmButton type="submit" variant="primary" disabled={disabled || !text.trim()} busy={sending}>{sending ? "Sending…" : "Send answer"}</WmButton>
      </div>
    </form>
  );
}

/** Hub v3.25: the Plan/Auto toggle before approval. */
function PlanControls({ job, plan, busy, run }: { job: JobView; plan: NonNullable<JobView["plan"]>; busy: boolean; run: (url: string, body?: unknown) => Promise<boolean> }) {
  const id = encodeURIComponent(job.id);
  if (!plan.canChangeDrive) return null;
  return <DriveField value={plan.drive} disabled={busy} onChange={(drive) => void run(`/api/ops/jobs/${id}/drive`, { drive })} />;
}

const REVISING = new Set<JobView["state"]>(["qualifying", "needs_answers"]);

/** The Qualifier's handoff, the latest stored version; while it is re-qualifying the page says this copy may change. */
function Handoff({ job, className, style }: { job: JobView; className: string; style: React.CSSProperties }) {
  return (
    <Section title="Handoff" className={className} style={style}>
      {job.handoff && REVISING.has(job.state) ? <p className="text-[13px] text-wm-amber">The Qualifier is revising this handoff; this is the last stored version.</p> : null}
      {job.handoff && job.handoffAt ? <p className={`text-sm leading-5 text-wm-subtle ${MONO}`}><time dateTime={job.handoffAt}>Updated {shortDateTime(job.handoffAt)}</time></p> : null}
      <ProjectDoc doc={job.handoff ?? ""} empty="No handoff yet." />
    </Section>
  );
}

function Actions({ job, pending, run, className, style }: {
  job: JobView; pending: string | null; run: (url: string, body?: unknown) => Promise<boolean>; className: string; style: React.CSSProperties;
}) {
  const [note, setNote] = React.useState("");
  const [noteError, setNoteError] = React.useState<string | null>(null);
  const id = encodeURIComponent(job.id);
  const { submit, approve, reject, cancel } = job.actions;
  const busy = pending !== null;
  const url = { submit: `/api/ops/jobs/${id}/submit`, approve: `/api/ops/jobs/${id}/approve`, reject: `/api/ops/jobs/${id}/reject`, cancel: `/api/ops/console/jobs/${id}/cancel` };
  if (!submit && !approve && !reject && !cancel) return null;
  return (
    <Section title="Actions" className={className} style={style}>
      {approve || reject ? <DictationField label="Decision note" value={note} onChange={(v) => { setNoteError(null); setNote(v); }} rows={2} maxLength={5_000} name="note" placeholder="Optional to approve, needed to reject…" error={noteError} /> : null}
      <div className="flex flex-wrap gap-2">
        {submit ? <WmButton variant="primary" disabled={busy} busy={pending === url.submit} onClick={() => run(url.submit)}>Submit to Qualifier</WmButton> : null}
        {approve ? (
          <WmButton variant="primary" disabled={busy} busy={pending === url.approve} onClick={() => run(url.approve, note.trim() ? { note: note.trim() } : {})}>Approve</WmButton>
        ) : null}
        {reject ? (
          <WmButton disabled={busy} busy={pending === url.reject}
            onClick={() => {
              if (!note.trim()) return setNoteError("Rejecting needs a note.");
              setNoteError(null);
              void run(url.reject, { note: note.trim() });
            }}>
            Reject
          </WmButton>
        ) : null}
        {approve && !reject ? <p className="text-[13px] text-wm-muted">Approves the latest handoff and ends the Qualifier&apos;s run</p> : null}
        {cancel ? (
          <WmButton variant="danger" disabled={busy} busy={pending === url.cancel}
            onClick={() => window.confirm(`Cancel "${job.title}"? It stops for good.`) && void run(url.cancel, note.trim() ? { note: note.trim() } : {})}>
            Cancel job
          </WmButton>
        ) : null}
      </div>
    </Section>
  );
}
