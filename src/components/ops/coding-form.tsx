"use client";

import * as React from "react";
import Link from "next/link";
import type { Lane } from "@ops-hub/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LANES } from "@/lib/ops/labels";
import { useOpsCall } from "./use-ops-call";

const field = "rounded-tile border border-input bg-surface px-3 py-2 text-md text-foreground";

/** A coding task: becomes a draft job in the chosen lane (starts on `lane`; give it key={lane} so a tab switch re-seeds it). The key is made once per filled-in form, so a retry returns the same job. */
export function CodingForm({ lane: initialLane = "personal" }: { lane?: Lane }) {
  const { call, busy, error } = useOpsCall();
  const [lane, setLane] = React.useState<Lane>(initialLane);
  const [repo, setRepo] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [key, setKey] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<string | null>(null);
  return (
    <form
      aria-label="New coding task"
      className="grid gap-3 rounded-tile border border-border bg-surface p-4 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const k = key ?? crypto.randomUUID();
        setKey(k);
        const r = (await call("POST", "/api/ops/coding", { lane, ...(repo.trim() ? { repo } : {}), title, description, idempotency_key: k })) as { id?: string } | null;
        if (r) {
          setCreated(r.id ?? "");
          setTitle("");
          setDescription("");
          setKey(null);
        }
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="coding-lane">Lane</Label>
        <select id="coding-lane" className={field} value={lane} onChange={(e) => setLane(e.target.value as Lane)}>
          {LANES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="coding-repo">Repo</Label>
        <Input id="coding-repo" placeholder="owner/name (empty: the Qualifier picks)" value={repo} onChange={(e) => setRepo(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1 md:col-span-2">
        <Label htmlFor="coding-title">Title</Label>
        <Input id="coding-title" required value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1 md:col-span-2">
        <Label htmlFor="coding-description">Description</Label>
        <textarea id="coding-description" required rows={4} className={field} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <Button type="submit" disabled={busy}>Create task</Button>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {created !== null && !error ? (
          <p role="status" className="text-sm text-muted">
            Draft created{created ? <>: <Link className="underline" href={`/ops/jobs/${encodeURIComponent(created)}`}>open it</Link> and submit it to the Qualifier</> : ""}.
          </p>
        ) : null}
      </div>
    </form>
  );
}
