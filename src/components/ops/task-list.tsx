"use client";

import * as React from "react";
import type { Task } from "@ops-hub/client";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KIND_LABEL, LANES, TASK_KINDS, formatDue, safeHref } from "@/lib/ops/labels";
import { useOpsCall } from "./use-ops-call";

type Group = { kind: Task["kind"]; tasks: Task[] };

const select = "h-9 rounded-md border border-input bg-surface px-2 text-md text-foreground";

function TaskRow({ task }: { task: Task }) {
  const { call, busy, error } = useOpsCall();
  const [est, setEst] = React.useState(task.estimate_min?.toString() ?? "");
  const estId = `est-${task.id}`;
  const estChanged = est !== (task.estimate_min?.toString() ?? "");
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-border py-3 last:border-b-0">
      <div className="min-w-48 flex-1">
        <p className="flex items-center gap-2 font-medium">
          {task.important ? <Star aria-label="Important" role="img" className="size-4 text-accent" /> : null}
          {task.title}
        </p>
        <p className="text-sm text-muted">
          {formatDue(task.due_at)} · {task.lane} · {task.source}
          {task.status === "in_progress" ? " · in progress" : ""}
          {safeHref(task.url) ? (
            <>
              {" · "}
              <a href={safeHref(task.url)!} target="_blank" rel="noreferrer" className="underline">Source</a>
            </>
          ) : null}
        </p>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void call("PATCH", `/api/ops/tasks/${encodeURIComponent(task.id)}`, { estimate_min: est === "" ? null : Number(est) });
        }}
      >
        <Label htmlFor={estId} className="text-sm text-muted">Estimate (min)</Label>
        <Input id={estId} type="number" min={0} step={5} className="w-24" value={est} onChange={(e) => setEst(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy || !estChanged}>Save</Button>
      </form>
      <Button disabled={busy} onClick={() => void call("PATCH", `/api/ops/tasks/${encodeURIComponent(task.id)}`, { status: "done" })}>
        Mark done
      </Button>
    </li>
  );
}

function AddTask() {
  const { call, busy, error } = useOpsCall();
  const [title, setTitle] = React.useState("");
  const [kind, setKind] = React.useState<Task["kind"]>("personal");
  const [lane, setLane] = React.useState<Task["lane"]>("personal");
  const [due, setDue] = React.useState("");
  const [est, setEst] = React.useState("");
  return (
    <form
      aria-label="Add a task"
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await call("POST", "/api/ops/tasks", {
          title,
          kind,
          lane,
          due_at: due ? new Date(due).toISOString() : null,
          estimate_min: est === "" ? null : Number(est),
        });
        if (ok) {
          setTitle("");
          setDue("");
          setEst("");
        }
      }}
    >
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <Label htmlFor="add-title">Title</Label>
        <Input id="add-title" required value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-kind">Kind</Label>
        <select id="add-kind" className={select} value={kind} onChange={(e) => setKind(e.target.value as Task["kind"])}>
          {TASK_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-lane">Lane</Label>
        <select id="add-lane" className={select} value={lane} onChange={(e) => setLane(e.target.value as Task["lane"])}>
          {LANES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-due">Due</Label>
        <Input id="add-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-est">Estimate (min)</Label>
        <Input id="add-est" type="number" min={0} step={5} className="w-24" value={est} onChange={(e) => setEst(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy}>Add task</Button>
      {error ? <p role="alert" className="w-full text-sm text-danger">{error}</p> : null}
    </form>
  );
}

export function TaskList({ groups }: { groups: Group[] }) {
  return (
    <div className="flex flex-col gap-6">
      <AddTask />
      {groups.length === 0 ? <p className="text-muted">No open tasks.</p> : null}
      {groups.map((g) => (
        <section key={g.kind} aria-labelledby={`kind-${g.kind}`}>
          <h2 id={`kind-${g.kind}`} className="mb-2 text-lg font-semibold">
            {KIND_LABEL[g.kind] ?? g.kind} <span className="text-muted">({g.tasks.length})</span>
          </h2>
          <ul className="rounded-xl border border-border bg-surface px-4">
            {g.tasks.map((t) => <TaskRow key={t.id} task={t} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
