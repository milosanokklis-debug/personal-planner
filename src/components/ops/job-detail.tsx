"use client";

import * as React from "react";
import type { Job } from "@ops-hub/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { splitImages } from "@/lib/attachments/shared";
import { formatDue, safeHref } from "@/lib/ops/labels";
import { activeFlags, canApprove } from "@/lib/ops/board";
import { estimateLabel, estimateOf, etaLabel } from "@/lib/ops/estimate";
import { repoOrNone } from "@/lib/ops/work-mode-stats";
import { PLAN_OPEN_STATES } from "@/lib/ops/work-mode-board";
import { ProjectDoc } from "@/components/work-mode/project-doc";
import { AnswerBox } from "./answer-box";
import { JobProofs } from "./job-proofs";
import { QuestionText } from "./question-text";
import { ReadAloud } from "./read-aloud";
import { useOpsCall } from "./use-ops-call";
import { usePoll } from "./use-poll";

function EstimateRow({ job }: { job: Job }) {
  const e = estimateOf(job);
  const eta = etaLabel({ state: job.state, estimate: e, progress: job.progress ?? [] }, new Date());
  if (!e) return eta ? <><dt className="text-muted">ETA</dt><dd>{eta}</dd></> : null;
  return (
    <>
      <dt className="text-muted">Estimate</dt>
      <dd>{estimateLabel(e)}{eta ? <span className="block">{eta}</span> : null}<span className="block text-muted">{e.reason}</span></dd>
    </>
  );
}

const field = "rounded-tile border border-input bg-surface px-3 py-2 text-md text-foreground";

function Approval({ job }: { job: Job }) {
  const { call, busy, error } = useOpsCall();
  const [note, setNote] = React.useState("");
  const [local, setLocal] = React.useState<string | null>(null);
  const trimmed = note.trim();
  return (
    <section aria-label="Approval" className="flex flex-col gap-3 rounded-tile border border-border-strong bg-surface p-4">
      <h2 className="text-lg font-semibold">Approve this job?</h2>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2"><h3 className="font-medium">Brief</h3>{job.brief ? <ReadAloud text={job.brief} /> : null}</div>
        <p className="whitespace-pre-line">{job.brief}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">Agent</dt><dd>{job.agent}</dd>
        <dt className="text-muted">Tier</dt><dd>{job.tier}</dd>
        <EstimateRow job={job} />
        <dt className="text-muted">Why</dt><dd>{job.reasoning}</dd>
      </dl>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`note-${job.id}`}>Note</Label>
        <textarea id={`note-${job.id}`} rows={2} className={field} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => { setLocal(null); void call("POST", `/api/ops/jobs/${encodeURIComponent(job.id)}/approve`, trimmed ? { note: trimmed } : {}); }}>Approve</Button>
        {job.state === "awaiting_approval" ? (
          <Button variant="outline" disabled={busy} onClick={() => {
            if (!trimmed) return setLocal("Add a note to say why you reject it.");
            setLocal(null);
            void call("POST", `/api/ops/jobs/${encodeURIComponent(job.id)}/reject`, { note: trimmed });
          }}>Reject</Button>
        ) : <p className="text-sm text-muted">Approves the latest handoff and ends the Qualifier&apos;s run</p>}
        {local ?? error ? <p role="alert" className="text-sm text-danger">{local ?? error}</p> : null}
      </div>
    </section>
  );
}

function Handoff({ handoff, at }: { handoff: string; at: string | null }) {
  return (
    <section aria-label="Handoff" className="flex flex-col gap-2">
      <h3 className="font-semibold">Handoff</h3>
      {at ? <p className="text-sm text-muted"><time dateTime={at}>Updated {formatDue(at)}</time></p> : null}
      <ProjectDoc doc={handoff} />
    </section>
  );
}

function Submit({ job }: { job: Job }) {
  const { call, busy, error } = useOpsCall();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy} onClick={() => void call("POST", `/api/ops/jobs/${encodeURIComponent(job.id)}/submit`, {})}>Submit to Qualifier</Button>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

export function JobDetail({ job }: { job: Job }) {
  const questions = job.questions ?? [];
  const flags = activeFlags(job);
  const progress = job.progress ?? [];
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold">{job.title}</h2>
        <span className="rounded-tile border border-border-strong bg-surface-2 px-1.5 font-mono text-xs uppercase tracking-wide text-muted">{job.state}</span>
        <span className="text-sm text-muted">{job.lane} · {repoOrNone(job.repo)}</span>
        {safeHref(job.pr_url) ? <a href={safeHref(job.pr_url)!} target="_blank" rel="noreferrer" className="text-sm underline">PR</a> : null}
      </header>
      {job.note ? <p className="text-sm text-muted">{job.note}</p> : null}
      {!canApprove(job) && (estimateOf(job) || !["done", "dead", "cancelled"].includes(job.state)) ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm"><EstimateRow job={job} /></dl>
      ) : null}
      {flags.length ? (
        <ul aria-label="Flags" className="flex flex-col gap-1">
          {flags.map((f) => (
            <li key={f.id} className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-tile border border-danger/50 bg-danger/10 px-1.5 font-semibold uppercase text-danger">{f.kind}</span>
              <span>{splitImages(f.reason).text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {job.state === "draft" ? <Submit job={job} /> : null}
      {job.handoff ? <Handoff handoff={job.handoff} at={job.handoff_at ?? null} /> : null}
      {canApprove(job) ? <Approval job={job} /> : null}
      {questions.length ? (
        <section aria-label="Questions" className="flex flex-col gap-2">
          <h3 className="font-semibold">Questions</h3>
          <div className="flex flex-col gap-2">
            {questions.map((q) => q.answer === null ? (
              <div key={q.id} className="rounded-tile border border-border-strong bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm"><QuestionText jobId={job.id} text={q.text} /></p>
                  <ReadAloud text={splitImages(q.text).text} />
                </div>
                <AnswerBox questionId={q.id} />
              </div>
            ) : (
              <div key={q.id} className="rounded-tile border border-border bg-surface p-3 text-sm">
                <p><QuestionText jobId={job.id} text={q.text} /></p>
                <p>{q.answer}</p>
                <p className="text-muted">Answered by {q.answered_by ?? "owner"}{q.audience ? ` (asked to ${q.audience})` : ""}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <section aria-label="Progress" className="flex flex-col gap-2">
        <h3 className="font-semibold">Progress</h3>
        {progress.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <ol className="flex flex-col gap-2">
            {progress.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="text-muted">{formatDue(p.at)}</span>
                {p.step !== null && p.of !== null ? <span className="font-medium">Step {p.step} of {p.of}</span> : null}
                <span>{splitImages(p.text).text}</span>
                {safeHref(p.issue_url) ? <a href={safeHref(p.issue_url)!} target="_blank" rel="noreferrer" className="underline">Issue</a> : null}
                {safeHref(p.pr_url) ? <a href={safeHref(p.pr_url)!} target="_blank" rel="noreferrer" className="underline">PR</a> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      {job.handoff && !PLAN_OPEN_STATES.includes(job.state) ? <JobProofs jobId={job.id} activity={job.last_activity_at} /> : null}
    </div>
  );
}

/** The job page: re-reads the job every 30 s so the Builder's progress shows as it is posted. */
export function JobLive({ initial }: { initial: Job }) {
  const { data: job, down } = usePoll<Job>(`/api/ops/jobs/${encodeURIComponent(initial.id)}`, "job", initial);
  return (
    <>
      {down ? <p role="status" className="mb-3 text-sm text-danger">Hub unavailable: showing the last state.</p> : null}
      <JobDetail job={job} />
    </>
  );
}
