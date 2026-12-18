"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Lane } from "@/lib/ops/lane";
import { H2, LABEL, postJson } from "./bits";
import { DictationField, WmButton, WmInput } from "./controls";
import { projectHref } from "./shell";
import { useDraft } from "./use-draft";

const EMPTY = { title: "", proposal: "", repos: "" };

const splitRepos = (v: string) => v.split(/[\s,]+/).filter(Boolean);

/** A new project in the lane (POST /api/ops/projects); the hub's planner writes its doc and sections. */
export function NewProjectForm({ lane }: { lane: Lane }) {
  const router = useRouter();
  const [fields, setFields, clearFields] = useDraft(`new-project:${lane}`, EMPTY);
  const { title, proposal, repos } = fields;
  const setField = (k: keyof typeof EMPTY): React.Dispatch<React.SetStateAction<string>> => (v) =>
    setFields((f) => ({ ...f, [k]: typeof v === "function" ? v(f[k]) : v }));
  const setTitle = setField("title");
  const setProposal = setField("proposal");
  const setRepos = setField("repos");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // One key per filled-in form, so a double submit makes one project.
  const [key] = React.useState(() => crypto.randomUUID());
  const reposId = React.useId();
  return (
    <form
      aria-labelledby="new-project-title"
      className="grid max-w-2xl gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await postJson<{ id: string }>("/api/ops/projects", { lane, title: title.trim(), proposal: proposal.trim(), repos: splitRepos(repos), idempotency_key: key });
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
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div>
        <WmButton type="submit" variant="primary" disabled={!title.trim() || !proposal.trim()} busy={busy}>{busy ? "Creating…" : "Create project"}</WmButton>
      </div>
    </form>
  );
}
