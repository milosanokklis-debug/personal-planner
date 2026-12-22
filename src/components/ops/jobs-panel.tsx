"use client";

import * as React from "react";
import Link from "next/link";
import type { FlagKind, Job, Lane } from "@ops-hub/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeHref } from "@/lib/ops/labels";
import { BOARD_FILTERS, activeFlags, boardJobs } from "@/lib/ops/board";
import { LANE_ACCENT, filterByLane } from "@/lib/ops/lane";
import { NO_REPO, opsStats } from "@/lib/ops/work-mode-stats";
import { estimateOf } from "@/lib/ops/estimate";
import { CodingForm } from "./coding-form";
import { EstimateBadge } from "./estimate-badge";
import { QuestionText } from "./question-text";
import { StatStrip } from "./stat-tiles";
import { usePoll } from "./use-poll";


async function send(method: string, path: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const b = (await res.json().catch(() => ({}))) as { error?: string };
    return b.error === "hub_unavailable" ? "Hub unavailable" : b.error ?? `Request failed (${res.status})`;
  } catch {
    return "Network error";
  }
}

function AnswerBox({ questionId, onAnswered }: { questionId: string; onAnswered: () => void }) {
  const [answer, setAnswer] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = `answer-${questionId}`;
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const err = await send("POST", `/api/ops/questions/${encodeURIComponent(questionId)}/answer`, { answer });
        setBusy(false);
        setError(err);
        if (!err) {
          setAnswer("");
          onAnswered();
        }
      }}
    >
      <Label htmlFor={id} className="sr-only">Answer</Label>
      <Input id={id} required className="min-w-64 flex-1" placeholder="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
      <Button type="submit" disabled={busy}>Send answer</Button>
      {error ? <p role="alert" className="w-full text-sm text-danger">{error}</p> : null}
    </form>
  );
}

function JobRow({ job, onChange }: { job: Job; onChange: () => void }) {
  const open = (job.questions ?? []).filter((q) => q.answer === null);
  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/ops/jobs/${encodeURIComponent(job.id)}`} className="font-medium underline">{job.title}</Link>
        <span className="rounded-tile border border-border-strong bg-surface-2 px-1.5 font-mono text-2xs uppercase tracking-wide text-muted" data-testid={`state-${job.id}`}>{job.state}</span>
        <EstimateBadge jobId={job.id} estimate={estimateOf(job)} className="border border-border-strong bg-surface-2 text-foreground" />
        {activeFlags(job).map((f) => <span key={f.id} className="rounded-tile border border-danger/50 bg-danger/10 px-1.5 text-2xs font-semibold uppercase tracking-wide text-danger">{f.kind}</span>)}
        <span className={`rounded-tile border px-1.5 font-mono text-2xs uppercase tracking-wide ${LANE_ACCENT[job.lane].badge}`} data-testid={`lane-${job.id}`}>{job.lane}</span>
        <span className="text-sm text-muted">{job.repo ? `${job.repo}:${job.path}` : NO_REPO}{job.attempts ? ` · attempts ${job.attempts}` : ""}</span>
        {safeHref(job.pr_url) ? <a href={safeHref(job.pr_url)!} target="_blank" rel="noreferrer" className="text-sm underline">PR</a> : null}
      </div>
      {job.note ? <p className="text-sm text-muted">{job.note}</p> : null}
      {open.map((q) => (
        <div key={q.id} className="mt-2 rounded-tile border border-border-strong bg-surface-2 p-3">
          <p className="text-sm"><span className="font-semibold">Question:</span> <QuestionText jobId={job.id} text={q.text} /></p>
          <AnswerBox questionId={q.id} onAnswered={onChange} />
        </div>
      ))}
    </li>
  );
}

/** `now` comes from the server render (so the day buckets hydrate the same) and then ticks each minute. */
export function JobsPanel({ initial, lane = null, now: initialNow }: { initial: Job[]; lane?: Lane | null; now?: number }) {
  const { data, down, reload } = usePoll<Job[]>("/api/ops/jobs", "jobs", initial);
  const [flag, setFlag] = React.useState<FlagKind | null>(null);
  const [now, setNow] = React.useState(() => initialNow ?? Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const jobs = boardJobs(data, flag, lane);
  // The strip follows the lane but not the board filter.
  const stats = React.useMemo(() => opsStats(filterByLane(data, lane), now), [data, lane, now]);
  return (
    <div className="flex flex-col gap-4">
      <StatStrip stats={stats} />
      <section aria-labelledby="coding-heading" className="flex flex-col gap-2">
        <h2 id="coding-heading" className="text-lg font-semibold">New coding task</h2>
        <CodingForm key={lane ?? "none"} lane={lane ?? undefined} />
      </section>
      {down ? <p role="status" className="text-sm text-danger">Hub unavailable: showing the last list.</p> : null}
      <section aria-labelledby="jobs-heading">
        <h2 id="jobs-heading" className="mb-2 text-lg font-semibold">Jobs</h2>
        <div role="group" aria-label="Board filter" className="mb-2 flex flex-wrap gap-2">
          {BOARD_FILTERS.map((f) => (
            <Button key={f.key} size="sm" variant={flag === f.key ? "default" : "outline"} aria-pressed={flag === f.key} onClick={() => setFlag(flag === f.key ? null : f.key)}>{f.label}</Button>
          ))}
        </div>
        {jobs.length === 0 ? <p className="text-muted">{flag ? "No jobs with that flag." : "No jobs yet."}</p> : (
          <ul className="rounded-tile border border-border bg-surface px-4">
            {jobs.map((j) => <JobRow key={j.id} job={j} onChange={() => void reload()} />)}
          </ul>
        )}
      </section>
    </div>
  );
}
