"use client";

import * as React from "react";
import type { JobProof } from "@ops-hub/client";
import { safeHref } from "@/lib/ops/labels";

function groupName(step: string): string {
  if (step.startsWith("done:")) return `Done when ${step.slice(5)}`;
  if (step === "simplicity") return "Simplicity";
  if (step === "qa") return "QA re-runs";
  return `Step ${step}`;
}

function rank(step: string): number {
  if (/^\d+$/.test(step)) return Number(step);
  if (step.startsWith("done:")) return 1000 + Number(step.slice(5));
  return step === "simplicity" ? 2000 : 3000;
}

function Row({ p }: { p: JobProof }) {
  const failed = p.exit_code !== null && p.exit_code !== 0;
  const href = p.link?.startsWith("http") ? safeHref(p.link) : null;
  return (
    <li className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-mono text-xs uppercase">{p.kind}</span>
        {p.sha ? <span className="font-mono text-xs text-muted">{p.sha.slice(0, 7)}</span> : null}
        {p.exit_code !== null ? <span className={failed ? "font-semibold text-danger" : "text-muted"}>exit {p.exit_code}{failed ? " (failed)" : ""}</span> : null}
        {p.command ? <code className="break-all font-mono text-xs">{p.command}</code> : null}
        {href ? <a href={href} target="_blank" rel="noreferrer" className="underline">{p.kind === "ci" ? "CI run" : "link"}</a> : p.link ? <span className="break-all font-mono text-xs">{p.link}</span> : null}
      </div>
      {p.excerpt ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted">Output</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">{p.excerpt}</pre>
        </details>
      ) : null}
    </li>
  );
}

/**
 * The Builder's proofs per handoff step (hub v3.78). Read on open and when the job's activity changes (each proof
 * bumps it), never while the tab is hidden: a hidden change is read once the tab shows. About one read per job
 * change seen, within the budgeted GET /v1/jobs/:id/proofs.
 */
export function JobProofs({ jobId, activity }: { jobId: string; activity: string | null | undefined }) {
  const [proofs, setProofs] = React.useState<JobProof[] | null>(null);
  const [down, setDown] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    const read = async () => {
      document.removeEventListener("visibilitychange", onShow);
      try {
        const res = await fetch(`/api/ops/jobs/${encodeURIComponent(jobId)}/proofs`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { proofs: JobProof[] };
        if (alive) { setProofs(body.proofs); setDown(false); }
      } catch {
        if (alive) setDown(true);
      }
    };
    const onShow = () => { if (!document.hidden) void read(); };
    if (document.hidden) document.addEventListener("visibilitychange", onShow);
    else void read();
    return () => { alive = false; document.removeEventListener("visibilitychange", onShow); };
  }, [jobId, activity]);

  const groups = new Map<string, JobProof[]>();
  for (const p of [...(proofs ?? [])].sort((a, b) => rank(a.step) - rank(b.step))) groups.set(p.step, [...(groups.get(p.step) ?? []), p]);
  return (
    <section aria-label="Proofs" className="flex flex-col gap-2">
      <h3 className="font-semibold">Proofs</h3>
      {down ? <p role="status" className="text-sm text-danger">Proofs not loaded: the hub did not answer.</p> : null}
      {proofs && groups.size === 0 ? <p className="text-sm text-muted">No proofs yet.</p> : null}
      {[...groups].map(([step, ps]) => (
        <section key={step} aria-label={groupName(step)} className="flex flex-col gap-1">
          <h4 className="text-sm font-medium">{groupName(step)}</h4>
          <ul className="flex flex-col gap-2">{ps.map((p) => <Row key={p.id} p={p} />)}</ul>
        </section>
      ))}
    </section>
  );
}
