"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ProjectMode } from "@ops-hub/client";
import type { Lane } from "@/lib/ops/lane";
import { BODY, H2, LABEL, postJson } from "./bits";
import { DictationField, WmButton, WmInput } from "./controls";
import { projectHref } from "./shell";
import { useDraft } from "./use-draft";

/** `mode` is empty until the first change, which stores the mode shown then: a later change of the default leaves the draft alone. */
const EMPTY = { title: "", proposal: "", repos: "", mode: "" };
const noText = (v: typeof EMPTY) => !v.title.trim() && !v.proposal.trim() && !v.repos.trim();

const MODES = [
  ["classic", "Classic", "Runs as projects do today."],
  ["managed", "AI-managed", "An AI project manager answers questions and handles stuck jobs within limits you approve."],
] as const;

const splitRepos = (v: string) => v.split(/[\s,]+/).filter(Boolean);

/** A new project in the lane (POST /api/ops/projects); the hub's planner writes its doc and sections. `defaultMode` is the owner's. */
export function NewProjectForm({ lane, defaultMode = "classic" }: { lane: Lane; defaultMode?: ProjectMode }) {
  const router = useRouter();
  const [fields, setFields, clearFields] = useDraft(`new-project:${lane}`, EMPTY, (v) => noText(v) && (v.mode === "" || v.mode === defaultMode));
  const { title, proposal, repos } = fields;
  /** A draft with text but no mode is from before the mode existed, so classic. */
  const modeOf = (f: typeof EMPTY): ProjectMode => (f.mode === "" && noText(f) ? defaultMode : f.mode === "managed" ? "managed" : "classic");
  const mode = modeOf(fields);
  const setField = (k: keyof typeof EMPTY): React.Dispatch<React.SetStateAction<string>> => (v) =>
    setFields((f) => ({ ...f, mode: modeOf(f), [k]: typeof v === "function" ? v(f[k]) : v }));
  const setTitle = setField("title");
  const setProposal = setField("proposal");
  const setRepos = setField("repos");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // One key per filled-in form, so a double submit makes one project.
  const [key] = React.useState(() => crypto.randomUUID());
  const reposId = React.useId();
  const modeId = React.useId();
  return (
    <form
      aria-labelledby="new-project-title"
      className="grid max-w-2xl gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await postJson<{ id: string }>("/api/ops/projects", { lane, title: title.trim(), proposal: proposal.trim(), repos: splitRepos(repos), mode, idempotency_key: key });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        clearFields();
        router.push(projectHref(r.value.id));
      }}
    >
      <h2 id="new-project-title" className={H2}>New project</h2>
      <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
      <DictationField label="Proposal" name="proposal" value={proposal} onChange={setProposal} rows={5} required maxLength={20_000} placeholder="What the project should achieve, and why…" />
      <div className="grid gap-1">
        <label htmlFor={reposId} className={LABEL}>Repos (owner/name, comma or space separated, up to 10; empty: the Qualifier picks)</label>
        <div className="flex items-start gap-2">
          <WmInput id={reposId} name="repos" value={repos} onChange={(e) => setRepos(e.target.value)} placeholder="owner/name…" autoComplete="off" spellCheck={false} translate="no"
            className="font-wm-mono font-stretch-[87.5%]" />
          <span aria-hidden="true" className="w-13 shrink-0 md:w-10" />
        </div>
      </div>
      <fieldset className="grid gap-1">
        <legend className={LABEL}>Mode</legend>
        {MODES.map(([v, label, hint]) => (
          <div key={v} className={`flex items-baseline gap-2 text-wm-text ${BODY}`}>
            <label className="flex shrink-0 items-baseline gap-2 font-semibold">
              {/* raw: a native radio; WmInput is for text entry */}
              <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setFields((f) => ({ ...f, mode: v }))} aria-describedby={`${modeId}-${v}`} className="accent-wm-lane" />
              {label}
            </label>
            <span id={`${modeId}-${v}`} className="text-[13px] text-wm-muted">{hint}</span>
          </div>
        ))}
      </fieldset>
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div>
        <WmButton type="submit" variant="primary" disabled={!title.trim() || !proposal.trim()} busy={busy}>{busy ? "Creating…" : "Create project"}</WmButton>
      </div>
    </form>
  );
}
