"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Lane } from "@/lib/ops/lane";
import { BUTTON_PRIMARY, DictationField, postJson } from "./bits";
import { jobHref } from "./shell";

/** A new coding job in the lane: a v3 draft (POST /api/ops/coding); the Qualifier refines it after Submit. */
export function NewJobForm({ lane, repos }: { lane: Lane; repos: string[] }) {
  const router = useRouter();
  const [repo, setRepo] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // One key per filled-in form, so a double submit makes one job.
  const [key] = React.useState(() => crypto.randomUUID());
  const repoId = React.useId();
  const listId = React.useId();

  return (
    <form
      aria-labelledby="new-job-title"
      className="grid max-w-2xl gap-4 px-4 py-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await postJson<{ id: string }>("/api/ops/coding", { lane, repo: repo.trim(), title: title.trim(), description: description.trim(), idempotency_key: key });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.push(jobHref(r.value.id));
      }}
    >
      <h1 id="new-job-title" className="font-mono text-xs font-semibold">
        <span className="text-wm-subtle">+</span> New job in the {lane} lane
      </h1>
      <div className="grid gap-1">
        <label htmlFor={repoId} className="font-mono text-[11px] tracking-wide text-wm-muted uppercase">Repo</label>
        <input id={repoId} list={listId} value={repo} onChange={(e) => setRepo(e.target.value)} name="repo" required maxLength={200} placeholder="owner/name…" autoComplete="off" spellCheck={false} translate="no"
          className="w-full rounded border border-wm-border bg-wm-backdrop px-2.5 py-1.5 font-mono text-[13px] placeholder:text-wm-subtle focus-visible:border-wm-blue focus-visible:outline-none" />
        <datalist id={listId}>
          {repos.map((r) => <option key={r} value={r} />)}
        </datalist>
      </div>
      <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
      <DictationField label="Description" name="description" value={description} onChange={setDescription} rows={6} required maxLength={20_000} placeholder="What should be built, and why…" />
      {error ? <p role="alert" className="text-xs text-wm-red">{error}</p> : null}
      <div>
        <button type="submit" disabled={busy || !repo.trim() || !title.trim() || !description.trim()} className={BUTTON_PRIMARY}>Create draft</button>
      </div>
    </form>
  );
}
