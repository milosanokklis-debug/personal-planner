"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, PencilIcon, RefreshCwIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ReviewItem } from "@/lib/documents/review";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";
import { GoalFormDialog, KIND_LABEL } from "./goal-form-dialog";
import type { GoalItem } from "./types";

export type SuggestionItem = ReviewItem;
type Decision = { itemId: string; action: "accept" | "reject" | "edit"; payload?: unknown };

const OTHER_KIND: Record<string, string> = {
  scholarship: "Scholarship",
  todo: "To-do",
  commitment: "Commitment",
  profile_fact: "About you",
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

// profile_fact items carry `text`, everything else `title`.
const titleKey = (i: SuggestionItem) => (i.kind === "profile_fact" ? "text" : "title");
const titleOf = (i: SuggestionItem) => str((i.payload as Record<string, unknown>)[titleKey(i)]);
const dateKey = (i: SuggestionItem) => (i.kind === "todo" ? "due" : i.kind === "scholarship" ? "deadline" : null);

function kindLabel(i: SuggestionItem): string {
  const p = i.payload as Record<string, unknown>;
  return i.kind === "goal" ? (KIND_LABEL[str(p.goal_kind)] ?? "Goal") : (OTHER_KIND[i.kind] ?? i.kind);
}

function detailBits(i: SuggestionItem): string[] {
  const p = i.payload as Record<string, unknown>;
  const out: string[] = [];
  if (str(p.frequency)) out.push(str(p.frequency));
  if (typeof p.duration_min === "number") out.push(`${p.duration_min} min`);
  const d = str(p.deadline) || str(p.due);
  if (d) out.push(`Due ${fmtDate(d)}`);
  return out;
}

// The goal form works on a goal row; build one from the suggestion so it is prefilled.
function asGoal(i: SuggestionItem): GoalItem {
  const p = i.payload as Record<string, unknown>;
  return {
    id: i.id,
    kind: str(p.goal_kind) || "other",
    title: str(p.title),
    notes: str(p.notes) || null,
    duration_min: typeof p.duration_min === "number" ? p.duration_min : null,
    frequency: str(p.frequency) || null,
    preferred_times: null,
    constraints: null,
    deadline: str(p.deadline) || null,
    priority: 0,
    active: 1,
  } as unknown as GoalItem;
}

export function Suggestions({ items }: { items: SuggestionItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<SuggestionItem | null>(null);

  // One review call per source document; returns an error message or null.
  async function decide(list: SuggestionItem[], make: (i: SuggestionItem) => Decision): Promise<string | null> {
    const byDoc = new Map<string, Decision[]>();
    for (const i of list) byDoc.set(i.document_id, [...(byDoc.get(i.document_id) ?? []), make(i)]);
    try {
      for (const [docId, decisions] of byDoc) {
        const res = await fetch(`/api/documents/${docId}/review`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decisions }),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          return data?.error ?? `Could not save (HTTP ${res.status}).`;
        }
      }
    } catch {
      return "Network error. Try again.";
    }
    router.refresh();
    return null;
  }

  async function run(list: SuggestionItem[], make: (i: SuggestionItem) => Decision) {
    setBusy(true);
    setError(null);
    const err = await decide(list, make);
    if (err) setError(err);
    setBusy(false);
  }

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/documents/autofill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      if (res.status === 429) {
        setError("Just refreshed, try again in a moment.");
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `Could not refresh (HTTP ${res.status}).`);
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setRefreshing(false);
    }
  }

  const errorEl = error ? (
    <p role="alert" className="text-md text-danger">
      {error}
    </p>
  ) : null;

  return (
    <section aria-labelledby="suggestions-heading" className="mb-6 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="suggestions-heading" className="text-lg font-semibold">
          Suggested for you
        </h2>
        {items.length > 0 ? (
          <Button variant="outline" className="h-10" disabled={busy} onClick={() => run(items, (i) => ({ itemId: i.id, action: "accept" }))}>
            <CheckIcon /> Accept all
          </Button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="text-lg font-semibold">Nothing to suggest yet</p>
          <p className="max-w-sm text-muted">Suggestions appear here once the planner has read your calendar and documents.</p>
          <Button variant="outline" className="h-10" disabled={refreshing} onClick={refresh}>
            <RefreshCwIcon className={refreshing ? "animate-spin" : undefined} /> {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
          {errorEl}
        </div>
      ) : (
        <>
          {errorEl}
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            {items.map((i) => {
              const title = titleOf(i);
              const bits = detailBits(i);
              const reason = str((i.payload as Record<string, unknown>).notes);
              return (
                <li key={i.id} className="min-w-0">
                  <Card className="h-full gap-3 p-4" data-testid="suggestion-card">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h3 className="text-lg font-semibold break-words">{title}</h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded-pill border border-border-strong bg-surface-2 px-2 py-0.5 text-muted">{kindLabel(i)}</span>
                        {i.change === "changed" ? <span className="rounded-pill bg-accent-band px-2 py-0.5 text-foreground">Updated</span> : null}
                      </div>
                    </div>
                    {bits.length ? (
                      <p className="flex flex-wrap gap-x-3 gap-y-1 text-md text-muted">
                        {bits.map((b) => (
                          <span key={b}>{b}</span>
                        ))}
                      </p>
                    ) : null}
                    {reason ? <p className="text-md break-words whitespace-pre-line text-subtle">{reason}</p> : null}
                    <div className="mt-auto flex flex-wrap gap-2 pt-1">
                      <Button className="h-10" disabled={busy} aria-label={`Accept ${title}`} onClick={() => run([i], () => ({ itemId: i.id, action: "accept" }))}>
                        <CheckIcon /> Accept
                      </Button>
                      <Button variant="outline" className="h-10" disabled={busy} aria-label={`Edit ${title}`} onClick={() => setEditing(i)}>
                        <PencilIcon /> Edit
                      </Button>
                      <Button variant="ghost" className="h-10 hover:text-danger" disabled={busy} aria-label={`Reject ${title}`} onClick={() => run([i], () => ({ itemId: i.id, action: "reject" }))}>
                        <XIcon /> Reject
                      </Button>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {editing?.kind === "goal" ? (
        <GoalFormDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          goal={asGoal(editing)}
          defaultKind="other"
          onSave={async (built) => {
            const target = editing;
            const payload = {
              ...(target.payload as Record<string, unknown>),
              title: built.title,
              goal_kind: built.kind,
              notes: built.notes,
              deadline: built.deadline,
              ...(built.duration_min != null ? { duration_min: built.duration_min } : {}),
              frequency: built.frequency,
            };
            return decide([target], () => ({ itemId: target.id, action: "edit", payload }));
          }}
        />
      ) : editing ? (
        <BasicEditDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(payload) => decide([editing], () => ({ itemId: editing.id, action: "edit", payload }))}
        />
      ) : null}
    </section>
  );
}

// Kinds the goal form cannot represent (to-do, scholarship, commitment, about-you): edit only the title/text and, where it has one, the date.
function BasicEditDialog({ item, onClose, onSave }: { item: SuggestionItem; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<string | null> }) {
  const p = item.payload as Record<string, unknown>;
  const tk = titleKey(item);
  const dk = dateKey(item);
  const [title, setTitle] = React.useState(str(p[tk]));
  const [date, setDate] = React.useState(dk ? str(p[dk]) : "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setErr("Enter a title.");
    const next: Record<string, unknown> = { ...p, [tk]: title.trim() };
    if (dk) next[dk] = date || null;
    setBusy(true);
    setErr(null);
    const res = await onSave(next);
    setBusy(false);
    if (res) setErr(res);
    else onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle>Edit suggestion</DialogTitle>
            <DialogDescription>{kindLabel(item)}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="suggestion-title">Title</Label>
                <Input id="suggestion-title" className="h-10 border-subtle" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
              </div>
              {dk ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="suggestion-date">{item.kind === "todo" ? "Due date" : "Deadline"}</Label>
                  <Input id="suggestion-date" type="date" className="h-10 border-subtle" value={date} onChange={(e) => setDate(e.target.value)} />
                </div>
              ) : null}
              {err ? (
                <p role="alert" className="text-md text-danger">
                  {err}
                </p>
              ) : null}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-10" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-10" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
