"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GROUPS, type ChecksData, type CheckView, type GroupKey, type JobCheckView } from "@/lib/ops/checks";
import type { Lane } from "@/lib/ops/lane";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { BODY, H1, H2, MONO, getJson, shortDateTime } from "./bits";
import { HubFailure, WmButton } from "./controls";
import { CheckEvidence, FixJobs, LINK, TodoLinks } from "./job-check";
import { OwnerTodos, closeTodo } from "./owner-todos";
import { jobHref } from "./shell";

// Resource budget: one read every two minutes, only while the tab shows.
const POLL_MS = 120_000;
/** Each opened problem row costs one hub read, so only the first rows have one. */
const MAX_FIX_READS = 20;

const AT_LABEL: Partial<Record<GroupKey, string>> = { waiting: "Waiting since", checking: "Being checked since" };

type Row = ChecksData["groups"][GroupKey][number];

/** The lane's finished jobs by what the Taskmaster found. `initial` null: the hub call failed (`initialError` says why). */
export function ChecksPane({ lane, initial, initialError }: { lane: Lane; initial: ChecksData | "hidden" | null; initialError: string | null }) {
  const router = useRouter();
  const [data, setData] = React.useState(initial);
  const [error, setError] = React.useState(initialError);
  // A new server render (router.refresh) brings newer checks; a failed one keeps the last.
  const [prev, setPrev] = React.useState(initial);
  if (initial !== prev) {
    setPrev(initial);
    if (initial) setData(initial);
    setError(initialError);
  }
  const writes = React.useRef(0);

  const reload = async () => {
    const before = writes.current;
    const r = await getJson<ChecksData>(`/api/ops/checks?lane=${lane}`);
    // Read before a to-do was closed: it would bring the to-do back.
    if (writes.current !== before) return true;
    const hidden = !r.ok && r.status === 404;
    if (r.ok) setData(r.value);
    else if (hidden) setData("hidden");
    setError(r.ok || hidden ? null : r.error);
    return r.ok || hidden;
  };
  useVisiblePoll(reload, POLL_MS);

  const onClose: React.ComponentProps<typeof OwnerTodos>["onClose"] = async (id, how) => {
    writes.current += 1;
    const r = await closeTodo(id, how);
    writes.current += 1;
    if (r.ok) {
      setData((d) => (d && d !== "hidden" ? { ...d, todos: d.todos.map((t) => (t.id === id ? { ...t, ...r.value } : t)) } : d));
      // The groups and the count on the Checks item.
      router.refresh();
    }
    return r;
  };

  return (
    <section aria-labelledby="checks-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="checks-title" className={H1}>Finished jobs</h1>
        <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{lane}</span>
      </header>
      <div className={`grid max-w-4xl min-w-0 gap-6 px-4 py-5 md:px-6 ${BODY}`}>
        {error ? <HubFailure text={error} onRetry={() => void reload()} /> : null}
        {data === "hidden" ? <p className="text-wm-subtle">This hub does not check finished jobs yet.</p> : null}
        {data && data !== "hidden" ? <><OwnerTodos todos={data.todos} onClose={onClose} /><Groups lane={lane} data={data} /></> : null}
      </div>
    </section>
  );
}

function Groups({ lane, data }: { lane: Lane; data: ChecksData }) {
  const empty = GROUPS.every((g) => data.groups[g.key].length === 0);
  return (
    <>
      {data.off ? (
        <p role="note" className="rounded-tile border border-wm-border bg-wm-amber-dim px-3 py-2 text-wm-amber">
          The Taskmaster is off, so no finished job is tested. To turn it on, set the hub setting <code className="font-wm-mono">taskmaster_daily</code> above 0.
        </p>
      ) : null}
      {empty ? <p className="text-wm-subtle">No finished job is waiting for a check.</p> : GROUPS.map((g) => (
        <section key={g.key} aria-label={g.title} className="min-w-0">
          <h2 className={H2}>{g.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{data.groups[g.key].length}</span></h2>
          <ul className="divide-y divide-wm-border">
            {data.groups[g.key].map((c, i) => <CheckRow key={c.id} lane={lane} check={c} readFixes={i < MAX_FIX_READS} todos={data.todos.filter((t) => t.jobId === c.jobId && t.state === "open")} />)}
          </ul>
        </section>
      ))}
    </>
  );
}

function CheckRow({ lane, check: c, readFixes, todos }: { lane: Lane; check: Row; readFixes: boolean; todos: ChecksData["todos"] }) {
  const [opened, setOpened] = React.useState(false);
  const problems = c.status === "problems";
  return (
    <li className="grid min-w-0 gap-1.5 py-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href={jobHref(c.jobId)} className="min-w-0 break-words hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{c.jobTitle}</Link>
        {c.at ? <span className={`text-xs leading-4 text-wm-subtle md:ml-auto ${MONO}`}>{AT_LABEL[c.status] ?? "Checked"} <time dateTime={c.at}>{shortDateTime(c.at)}</time></span> : null}
      </div>
      {c.reason ? <p className="break-words whitespace-pre-wrap text-wm-muted">{c.reason}</p> : null}
      {c.status === "waits_owner" ? <TodoLinks lane={lane} todos={todos} /> : null}
      {problems && !readFixes ? <Link href={jobHref(c.jobId)} aria-label={`Fix jobs of ${c.jobTitle}`} className={LINK}>Fix jobs</Link> : null}
      {problems || c.items.length || Object.keys(c.versions).length ? (
        <details onToggle={(e) => { if (e.currentTarget.open) setOpened(true); }}>
          <summary className="flex min-h-11 cursor-pointer items-center text-[13px] leading-5 text-wm-muted focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">
            What was tested<span className="sr-only"> in {c.jobTitle}</span>
          </summary>
          <div className="grid gap-3 pt-1 pb-2">
            <CheckEvidence check={c} />
            {problems && readFixes && opened ? <FixesOf check={c} /> : null}
          </div>
        </details>
      ) : null}
    </li>
  );
}

/** The fix jobs of one check: read when its row is first opened. */
function FixesOf({ check: { id, jobId } }: { check: CheckView }) {
  const [fixes, setFixes] = React.useState<JobCheckView["fixes"] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const read = React.useCallback(() => getJson<JobCheckView>(`/api/ops/console/jobs/${encodeURIComponent(jobId)}/check`).then((r) => {
    if (r.ok) setFixes(r.value.fixes.filter((f) => f.checkId === id));
    setError(r.ok ? null : r.error);
  }), [id, jobId]);
  React.useEffect(() => void read(), [read]);
  if (error) return <p role="alert" className="flex flex-wrap items-center gap-2 text-wm-red">Fix jobs not loaded. {error} <WmButton onClick={() => void read()}>Try again</WmButton></p>;
  if (fixes === null) return <p role="status" className="text-wm-subtle">Loading the fix jobs…</p>;
  return fixes.length ? <FixJobs fixes={fixes} /> : <p className="text-wm-subtle">No fix job yet.</p>;
}
