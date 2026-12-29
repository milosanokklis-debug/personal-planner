"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RULE_TEXT, limitLabel } from "@/lib/ops/limits";
import { reviewOf, type Plan } from "@/lib/ops/plan-approval";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { BODY, H2, LABEL, LinkedText, MONO, STARTS, postJson } from "./bits";
import { HubFailure, WmButton } from "./controls";
import { kanbanHref } from "./kanban-switcher";
import { ProjectDoc } from "./project-doc";
import { refusal } from "./use-kanban";

const DEFAULTS = "the PM asks you before it spends money, deletes data, handles secrets, publishes, changes the goal or works in another lane.";
const NOTE = "text-[13px] text-wm-subtle";

/** Where a managed project starts instead of with a Start button: the review on its board. */
export function PlanApprovalLink({ id, title }: { id: string; title?: string }) {
  return (
    <Link href={`${kanbanHref(id)}#plan`} prefetch={false} aria-label={title && `Review the plan of ${title}`}
      className="inline-flex min-h-11 items-center px-1 text-md font-semibold text-wm-blue underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">
      Review the plan
    </Link>
  );
}

/** A managed project's plan and limits, for the owner to approve as shown; the project starts with that. Null: nothing to approve. */
export function PlanApproval({ plan }: { plan: Plan | "failed" | null }) {
  const router = useRouter();
  const [sending, setSending] = React.useState(false);
  const [started, setStarted] = React.useState(false);
  const [error, setError] = React.useState("");
  const done = React.useRef<HTMLParagraphElement>(null);
  const gone = started && plan === null;
  React.useEffect(() => {
    if (gone) done.current?.focus(); // the button that had the focus is gone
  }, [gone]);
  if (gone) return <p ref={done} role="status" tabIndex={-1} className={`outline-none ${BODY}`}>The project is started.</p>;
  if (plan === null) return null;
  if (plan === "failed") return <HubFailure title="The plan could not be read." text="The hub did not answer. Until it does, the project cannot be approved here." />;

  const missing = !plan.goal?.trim() ? "The project has no goal yet. Ask the PM to write one." : !plan.sections.length ? "The plan has no sections yet." : "";

  async function approve(shown: Plan) {
    setSending(true);
    setError("");
    const r = await postJson(`/api/ops/projects/${encodeURIComponent(shown.id)}/start`, { review: reviewOf(shown) });
    setSending(false);
    setStarted(r.ok);
    if (!r.ok) setError(r.code === "plan_changed" ? "The plan changed after you opened it, so nothing was started. This is the plan as it is now: read it and approve again." : refusal(r));
    if (r.ok || r.code === "plan_changed") router.refresh();
  }

  return (
    <section id="plan" aria-labelledby="plan-title" className={`grid max-w-3xl scroll-mt-4 gap-4 rounded-tile border border-wm-border-strong bg-wm-card p-4 [overflow-wrap:anywhere] ${BODY}`}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="plan-title" className={H2}>Plan to approve</h2>
        <EstimateBadge jobId={plan.id} estimate={plan.estimate} className="border border-wm-border text-wm-muted" />
      </div>
      <Part title="Goal"><p className={plan.goal ? "whitespace-pre-wrap" : NOTE}>{plan.goal ?? "No goal"}</p></Part>
      <Part title="Sections">
        {plan.sections.length ? (
          <ol aria-label="Sections" className="grid list-decimal gap-2 pl-5">
            {plan.sections.map((s) => (
              <li key={s.key}>
                <span className="font-semibold">{s.title}</span> <span className={`text-xs text-wm-subtle ${MONO}`}>{s.repo}{s.depends_on.length ? ` · after ${s.depends_on.join(", ")}` : ""}</span>
                <p className="text-wm-muted"><LinkedText text={s.summary} /></p>
              </li>
            ))}
          </ol>
        ) : <p className={NOTE}>No sections</p>}
      </Part>
      <Part title="Plan doc"><ProjectDoc doc={plan.doc} /></Part>
      <Part title="Limits"><Limits plan={plan} /></Part>
      <div className="grid justify-items-start gap-2">
        {missing ? <p id="plan-missing" className="text-md text-wm-amber">{missing}</p> : null}
        {error ? <p role="alert" className="text-md text-wm-red">{error}</p> : null}
        <p className={NOTE}>{STARTS}</p>
        <WmButton variant="primary" disabled={missing !== ""} busy={sending} aria-describedby={missing ? "plan-missing" : undefined} onClick={() => void approve(plan)}>Approve and start</WmButton>
      </div>
    </section>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="grid min-w-0 gap-1"><h3 className={LABEL}>{title}</h3>{children}</div>;
}

/** What the PM may do alone once the project runs: the draft, else the limits the owner saved before, else the defaults. */
function Limits({ plan }: { plan: Plan }) {
  const list = plan.limits_draft ?? plan.limits;
  if (!list) return <p className="text-wm-muted">No limits were drafted, so the defaults apply: {DEFAULTS}</p>;
  return (
    <>
      {plan.limits_draft ? null : <p className="text-wm-muted">No new limits were drafted, so the limits you saved apply.</p>}
      <ul aria-label="Limits" className="grid gap-1">
        {Object.entries(list.rules).map(([key, rule]) => <li key={key}>{limitLabel(key)}: {RULE_TEXT[rule]}</li>)}
        {list.notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <p className={NOTE}>For anything not listed the defaults apply: {DEFAULTS}</p>
    </>
  );
}
