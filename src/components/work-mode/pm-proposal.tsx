"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Project } from "@ops-hub/client";
import { RULE_TEXT, limitChanges } from "@/lib/ops/limits";
import type { Proposal } from "@/lib/ops/pm-chat-shape";
import { BODY, H2, LABEL, getJson, postJson, type Answer } from "./bits";
import { WmButton } from "./controls";
import type { SubHeading } from "./pm-chat";
import { failure, refusal } from "./use-kanban";

/** A goal or limits the PM proposed in the chat that differ from what the project has, for the owner to save. */
export function PmProposal({ heading: Heading, projectId, goal, proposal, reload }: { heading: SubHeading; projectId: string; goal: string | null; proposal: Proposal; /** Reads the chat, which has the goal. */ reload: () => Promise<boolean> }) {
  const url = `/api/ops/projects/${encodeURIComponent(projectId)}`;
  const router = useRouter();
  /** The project's limits now; undefined until read. They are read only when the PM proposes others. */
  const [limits, setLimits] = React.useState<Project["limits"]>();
  const [error, setError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const asked = JSON.stringify(proposal.limits);
  const show = React.useCallback((r: Answer<Project>) => {
    setError(r.ok ? "" : failure(r));
    if (r.ok) setLimits(r.value.limits ?? null);
  }, []);
  const read = async () => show(await getJson<Project>(url));
  React.useEffect(() => {
    if (asked) void getJson<Project>(url).then(show); // for each new proposal: the owner may have changed them elsewhere
  }, [asked, url, show]);

  const newGoal = proposal.goal !== undefined && proposal.goal !== goal ? proposal.goal : undefined;
  const changes = proposal.limits && limits !== undefined ? limitChanges(limits, proposal.limits) : null;
  const newLimits = changes && changes.rules.length + changes.added.length + changes.removed.length > 0 ? proposal.limits : undefined;
  const unread = asked !== undefined && limits === undefined;
  if (newGoal === undefined && !newLimits && !(unread && error)) return null;

  async function save() {
    setSaving(true);
    setError("");
    // Saving replaces the goal and the whole list of limits, so they must still be the ones shown above.
    const now = await getJson<Project>(url);
    const goalMoved = now.ok && newGoal !== undefined && (now.value.goal ?? null) !== goal;
    const limitsMoved = now.ok && newLimits !== undefined && now.value.limits?.version !== limits?.version;
    if (!now.ok || goalMoved || limitsMoved) {
      show(now);
      if (goalMoved) await reload();
      if (now.ok) setError("This changed meanwhile, so nothing was saved. Check the changes above and save again.");
      setSaving(false);
      return;
    }
    const r = await postJson(url, { goal: newGoal, limits: newLimits }, "PATCH");
    if (!r.ok) setError(refusal(r));
    else {
      await Promise.all([reload(), newLimits ? read() : null]);
      router.refresh(); // the page's plan to approve shows them too
    }
    setSaving(false);
  }

  const id = `proposal-${projectId}`;
  return (
    <section aria-labelledby={id} className={`grid gap-3 rounded-tile border border-wm-border-strong bg-wm-card p-3 [overflow-wrap:anywhere] ${BODY}`}>
      <Heading id={id} className={H2}>The PM proposes</Heading>
      {newGoal === undefined ? null : (
        <dl className="grid gap-1">
          <dt className={LABEL}>Goal now</dt><dd className="text-wm-muted">{goal ?? "No goal"}</dd>
          <dt className={LABEL}>Proposed goal</dt><dd className="whitespace-pre-wrap">{newGoal}</dd>
        </dl>
      )}
      {newLimits && changes ? (
        <div className="grid gap-1">
          <p className={LABEL}>Proposed limits</p>
          <ul className="grid gap-1">
            {changes.rules.map((r) => <li key={r.key}><span>{r.label}</span>: {RULE_TEXT[r.from]} → {RULE_TEXT[r.to]}</li>)}
            {changes.added.map((n) => <li key={`+${n}`}>New note: <span>{n}</span></li>)}
            {changes.removed.map((n) => <li key={`-${n}`}>Note removed: <span>{n}</span></li>)}
          </ul>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-md text-wm-red">{error}</p> : null}
      {unread ? (error ? <WmButton onClick={read} className="justify-self-start">Read the limits again</WmButton> : <p role="status" className="text-wm-subtle">Reading the limits…</p>)
        : <WmButton variant="primary" busy={saving} onClick={save} className="justify-self-start">{saving ? "Saving…" : "Save"}</WmButton>}
    </section>
  );
}
