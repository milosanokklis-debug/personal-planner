"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Lane } from "@/lib/ops/lane";
import { NO_REPO_YET } from "@/lib/ops/work-mode-overview";
import { LABEL, postJson } from "./bits";
import { DictationField, WmButton, WmSelect } from "./controls";

/** Notes an idea: a draft job the hub leaves alone until the owner submits it on its page. */
export function IdeaForm({ lane, repos, repo: preset }: { lane: Lane; /** The repos on offer; null when the hub's list did not load. */ repos: string[] | null; repo: string | null }) {
  const router = useRouter();
  const [title, setTitle] = React.useState("");
  const [note, setNote] = React.useState("");
  const [repo, setRepo] = React.useState(preset && repos?.includes(preset) ? preset : "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [added, setAdded] = React.useState<string | null>(null);
  // One key per idea as written: a double send makes one draft, an edit after a failed send makes a new one.
  const sent = React.useRef<{ text: string; key: string } | null>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setAdded(null);
    const idea = { lane, ...(repo ? { repo } : {}), title: title.trim(), description: note.trim() || title.trim() };
    const text = JSON.stringify(idea);
    if (sent.current?.text !== text) sent.current = { text, key: crypto.randomUUID() };
    const r = await postJson("/api/ops/coding", { ...idea, idempotency_key: sent.current.key });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setTitle("");
    setNote("");
    sent.current = null;
    setAdded(`Idea added: ${repo || NO_REPO_YET}.`);
    router.refresh();
  };

  return (
    <details className="w-full rounded-tile border border-wm-border">
      <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[13px] leading-4 text-wm-muted focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-9">+ Add idea</summary>
      <form onSubmit={(e) => void send(e)} className="grid gap-3 border-t border-wm-border p-3">
        <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
        <DictationField label="Note (optional)" name="note" value={note} onChange={setNote} rows={3} maxLength={20_000} />
        <label className="grid min-w-0 gap-1">
          <span className={LABEL}>Repo</span>
          <WmSelect value={repo} onChange={(e) => setRepo(e.target.value)} name="repo" translate="no">
            <option value="">{NO_REPO_YET}</option>
            {(repos ?? []).map((r) => <option key={r} value={r}>{r}</option>)}
          </WmSelect>
        </label>
        {repos === null ? <p role="alert" className="text-[13px] text-wm-red">Could not load the hub repos list.</p> : null}
        {error ? <p role="alert" className="text-[13px] break-words text-wm-red">{error}</p> : null}
        <WmButton type="submit" disabled={!title.trim()} busy={busy} className="justify-self-start">Save idea</WmButton>
        <p role="status" className="text-[13px] break-words text-wm-muted empty:hidden">{added}</p>
      </form>
    </details>
  );
}
