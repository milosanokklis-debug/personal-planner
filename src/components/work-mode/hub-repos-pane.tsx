"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BODY, H1, H2, LABEL, MONO, postJson } from "./bits";
import { WmButton, WmInput } from "./controls";
import { enterCls, stagger, useEnter } from "./motion-toggle";

/** The hub lane's repo allowlist; only the owner gets the Add form (the route checks it again). */
export function HubReposPane({ repos, isOwner }: { repos: string[]; isOwner: boolean }) {
  const router = useRouter();
  const enter = enterCls(useEnter());
  const [repo, setRepo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const repoId = React.useId();
  const errorId = React.useId();
  return (
    <section aria-labelledby="hub-repos-title" className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="hub-repos-title" className={H1}>Hub repos</h1>
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{repos.length} repo{repos.length === 1 ? "" : "s"}</span>
      </header>
      {repos.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No hub repos yet.</p> : null}
      <ul aria-label="Hub repos" style={stagger(0)} className={`divide-y divide-wm-border border-b border-wm-border ${enter}`}>
        {repos.map((r) => (
          <li key={r} translate="no" className={`flex min-h-12 items-center px-4 py-3 break-all md:px-6 ${BODY} ${MONO}`}>{r}</li>
        ))}
      </ul>
      {isOwner ? (
        <form
          aria-labelledby="hub-repos-add"
          style={stagger(1)}
          className={`grid max-w-2xl gap-4 px-4 py-6 md:px-6 ${enter}`}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            const r = await postJson<{ repos: string[] }>("/api/ops/hub-repos", { repo: repo.trim() });
            setBusy(false);
            if (!r.ok) return setError(r.error);
            setRepo("");
            router.refresh();
          }}
        >
          <h2 id="hub-repos-add" className={H2}>Add a repo</h2>
          <div className="grid gap-1">
            <label htmlFor={repoId} className={LABEL}>Repo (owner/name)</label>
            <WmInput id={repoId} name="repo" value={repo} onChange={(e) => setRepo(e.target.value)} required maxLength={200} placeholder="owner/name…" autoComplete="off" spellCheck={false} translate="no"
              invalid={error !== null} aria-describedby={error ? errorId : undefined} className="font-wm-mono font-stretch-[87.5%]" />
          </div>
          {error ? <p id={errorId} role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
          <div>
            <WmButton type="submit" variant="primary" disabled={!repo.trim()} busy={busy}>{busy ? "Adding…" : "Add"}</WmButton>
          </div>
        </form>
      ) : null}
    </section>
  );
}
