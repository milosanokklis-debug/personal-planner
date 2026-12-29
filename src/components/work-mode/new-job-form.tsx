"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AttachmentDropZone, AttachmentPicker, useAttachments } from "@/components/attachments/attachment-picker";
import type { Priority } from "@ops-hub/client";
import type { Lane } from "@/lib/ops/lane";
import { NORMAL } from "@/lib/ops/priority";
import { DriveField, H1, LABEL, hubError, postJson } from "./bits";
import { DictationField, PriorityField, WmButton, WmInput, WmSelect } from "./controls";
import { enterCls, useEnter } from "./motion-toggle";
import { NO_REPO } from "@/lib/ops/work-mode-stats";
import { jobHref } from "./shell";
import { useDraft } from "./use-draft";

type Fields = { repo: string; title: string; description: string; drive: "auto" | "plan"; priority: string };
const EMPTY: Fields = { repo: "", title: "", description: "", drive: "auto", priority: String(NORMAL) };
const REPO_REFUSED = hubError("not_hub_repo", 422);
const blank = (f: Fields) => !f.repo.trim() && !f.title.trim() && !f.description.trim();

/**
 * A new coding job in the lane: a v3 draft (POST /api/ops/coding); the Qualifier refines it after Submit.
 * `restrictRepos`: the repo is picked from `repos` only (the hub lane's allowlist); null means the list did not load.
 * `agent`: a stage agent the owner is talking to: it is requested, the drive is plan, and the job chat opens after Submit.
 * No repo (the default) leaves it to the Qualifier (hub v3.51). Images pasted, dropped or picked go with the job as references.
 */
export function NewJobForm({ lane, repos, restrictRepos = false, agent }: { lane: Lane; repos: string[] | null; restrictRepos?: boolean; agent?: string }) {
  const router = useRouter();
  const [fields, setFields, clearFields] = useDraft<Fields>(agent ? `new-job:${lane}:${agent}` : `new-job:${lane}`, EMPTY, blank);
  const { repo, title, description, drive } = fields;
  const priority = Number(fields.priority) as Priority;
  const setField = <K extends keyof Fields>(k: K): React.Dispatch<React.SetStateAction<Fields[K]>> => (v) =>
    setFields((f) => ({ ...f, [k]: typeof v === "function" ? v(f[k]) : v }));
  const setRepo = setField("repo");
  const setTitle = setField("title");
  const setDescription = setField("description");
  const setDrive = setField("drive");
  const files = useAttachments({ scope: "console", imagesOnly: true });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // One key per filled-in form, so a double submit makes one job.
  const [key] = React.useState(() => crypto.randomUUID());
  const repoId = React.useId();
  const listId = React.useId();
  const repoNoteId = React.useId();
  const errorId = React.useId();
  const repoInvalid = (restrictRepos && repos === null) || error === REPO_REFUSED;
  const repoNote = repoInvalid ? (error === REPO_REFUSED ? errorId : repoNoteId) : undefined;
  const enter = useEnter();

  return (
    <>
      <header className="flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="new-job-title" className={H1}>
          <span className="text-wm-subtle">+</span> New job in the {lane} lane
        </h1>
      </header>
      <AttachmentDropZone attachments={files} tone="wm" className="max-w-2xl">
        <form
          aria-labelledby="new-job-title"
          className={`grid max-w-2xl gap-4 px-4 py-6 md:px-6 ${enterCls(enter)}`}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            const r = await postJson<{ id: string }>("/api/ops/coding", { lane, ...(repo.trim() ? { repo: repo.trim() } : {}), title: title.trim(), description: description.trim(), priority, idempotency_key: key, ...(agent ? { requested_agent: agent, drive: "plan" } : drive === "plan" ? { drive } : {}), ...(files.ids.length ? { attachments: files.ids } : {}) });
            setBusy(false);
            if (!r.ok) return setError(r.error);
            clearFields();
            files.clear();
            router.push(agent ? `${jobHref(r.value.id)}#chat-title` : jobHref(r.value.id));
          }}
        >
          <div className="grid gap-1">
            <label htmlFor={repoId} className={LABEL}>Repo</label>
            <div className="flex items-start gap-2">
              {restrictRepos ? (
                <WmSelect id={repoId} value={repo} onChange={(e) => setRepo(e.target.value)} name="repo" translate="no" invalid={repoInvalid} aria-describedby={repoNote} className="font-wm-mono font-stretch-[87.5%]">
                  <option value="">Let the Qualifier pick</option>
                  {(repos ?? []).map((r) => <option key={r} value={r}>{r}</option>)}
                </WmSelect>
              ) : (
                <WmInput id={repoId} list={listId} value={repo} onChange={(e) => setRepo(e.target.value)} name="repo" maxLength={200} placeholder="owner/name, or empty: the Qualifier picks…" autoComplete="off" spellCheck={false} translate="no"
                  invalid={repoInvalid} aria-describedby={repoNote} className="font-wm-mono font-stretch-[87.5%]" />
              )}
              <span aria-hidden="true" className="w-13 shrink-0 md:w-10" />
            </div>
            {restrictRepos ? (
              repos === null ? <p id={repoNoteId} role="alert" className="text-[13px] text-wm-red">Could not load the hub repos list.</p>
              : repos.length === 0 ? <p className="text-[13px] text-wm-subtle">No hub repos yet. The owner can add them under Hub repos.</p> : null
            ) : (
              <datalist id={listId}>
                {(repos ?? []).filter((r) => r !== NO_REPO).map((r) => <option key={r} value={r} />)}
              </datalist>
            )}
          </div>
          <DictationField label="Title" name="title" multiline={false} value={title} onChange={setTitle} required maxLength={300} />
          <DictationField label="Description" name="description" value={description} onChange={setDescription} rows={6} required maxLength={20_000} placeholder="What should be built, and why…" />
          <PriorityField value={priority} onChange={(p) => setField("priority")(String(p))} />
          {agent ? (
            <p className={LABEL}>Requested agent: <span className="font-wm-mono" translate="no">{agent}</span>. PLAN drive: you talk it through in the job chat.</p>
          ) : (
            <DriveField value={drive} onChange={setDrive} />
          )}
          <div className="grid gap-1">
            <span className={LABEL}>Reference images (optional: paste, drop or attach)</span>
            <AttachmentPicker attachments={files} tone="wm" />
          </div>
          {error ? <p id={errorId} role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
          <div>
            <WmButton type="submit" variant="primary" disabled={!title.trim() || !description.trim() || files.busy} busy={busy}>{busy ? "Creating…" : "Create draft"}</WmButton>
          </div>
        </form>
      </AttachmentDropZone>
    </>
  );
}
