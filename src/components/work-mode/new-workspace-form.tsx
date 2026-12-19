"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Lane } from "@/lib/ops/lane";
import { H2, postJson } from "./bits";
import { DictationField, WmButton } from "./controls";
import { projectHref } from "./shell";
import { useDraft } from "./use-draft";

const EMPTY = { title: "", brief: "" };

/** A new workspace in the lane (hub v3.75): no repos and no planning; it opens active with its console. */
export function NewWorkspaceForm({ lane }: { lane: Lane }) {
  const router = useRouter();
  const [fields, setFields, clearFields] = useDraft(`new-workspace:${lane}`, EMPTY);
  const setField = (k: keyof typeof EMPTY): React.Dispatch<React.SetStateAction<string>> => (v) =>
    setFields((f) => ({ ...f, [k]: typeof v === "function" ? v(f[k]) : v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // One key per filled-in form, so a double submit makes one workspace.
  const [key] = React.useState(() => crypto.randomUUID());
  return (
    <form
      aria-labelledby="new-workspace-title"
      className="grid max-w-2xl gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await postJson<{ id: string }>("/api/ops/projects", { lane, kind: "workspace", title: fields.title.trim(), proposal: fields.brief.trim(), idempotency_key: key });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        clearFields();
        router.push(projectHref(r.value.id));
      }}
    >
      <h2 id="new-workspace-title" className={H2}>New workspace</h2>
      <DictationField label="Title" name="title" multiline={false} value={fields.title} onChange={setField("title")} required maxLength={300} />
      <DictationField label="Brief" name="brief" value={fields.brief} onChange={setField("brief")} rows={3} required maxLength={20_000} placeholder="Research, an assignment, a life task: what it is for…" />
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div>
        <WmButton type="submit" variant="primary" disabled={!fields.title.trim() || !fields.brief.trim()} busy={busy}>{busy ? "Creating…" : "Create workspace"}</WmButton>
      </div>
    </form>
  );
}
