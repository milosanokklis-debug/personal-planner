"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckIcon, XIcon } from "lucide-react";
import { Input } from "@/components/ui/input";

type Kind = "goal" | "scholarship" | "todo" | "commitment" | "profile_fact";
interface Item {
  id: string;
  kind: Kind;
  change: "new" | "changed" | "removed" | "same";
  status: "pending" | "accepted" | "rejected" | "superseded";
  payload: Record<string, unknown>;
  previous?: Record<string, unknown> | null;
}
interface Review {
  extraction: { status: string; error: string | null } | null;
  items: Item[];
}

const GROUPS: { kind: Kind; title: string }[] = [
  { kind: "goal", title: "Goals" },
  { kind: "scholarship", title: "Scholarships" },
  { kind: "todo", title: "To-dos" },
  { kind: "commitment", title: "Commitments" },
  { kind: "profile_fact", title: "About you" },
];
const BADGE = {
  new: { label: "New", cls: "bg-success/15 text-success" },
  changed: { label: "Changed", cls: "bg-accent/15 text-accent" },
  removed: { label: "Removed", cls: "bg-danger/15 text-danger" },
  same: null,
} as const;
const STATUS_LABEL = { pending: "", accepted: "Accepted", rejected: "Rejected", superseded: "Superseded" } as const;
const field = (k: Kind) => (k === "profile_fact" ? "text" : "title");
const str = (v: unknown) => (typeof v === "string" ? v : "");

type Milestone = { title: string; due: string };
// Keep only object entries; missing title/due become "" so nothing renders as "undefined".
const msList = (v: unknown): Milestone[] =>
  Array.isArray(v)
    ? v
        .filter((m): m is Record<string, unknown> => typeof m === "object" && m !== null)
        .map((m) => ({ title: str(m.title), due: str(m.due) }))
    : [];
const msText = (ms: Milestone[]) => ms.map((m) => `${m.title} (${m.due})`).join(", ");
const msKey = (v: unknown) => msText(msList(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Old value, struck through and spelled out so it does not rely on colour alone.
function Was({ children }: { children: string }) {
  return (
    <del className="text-sm text-muted">
      was {children}
    </del>
  );
}

function Detail({ item }: { item: Item }) {
  const p = item.payload;
  const prev = item.change === "changed" ? item.previous : null;
  // Previous value of a field, only when it differs from the current one.
  const old = (k: string) => (prev && !same(prev[k], p[k]) ? prev[k] : undefined);
  const bits: string[] = [];
  const was: string[] = [];
  const addWas = (v: unknown, fmt: (x: string) => string = (x) => x) => {
    if (v !== undefined) was.push(v === null || v === "" ? "(empty)" : fmt(String(v)));
  };
  if (item.kind === "scholarship") {
    if (p.deadline) bits.push(`Deadline ${str(p.deadline)}`);
    if (p.amount) bits.push(str(p.amount));
    addWas(old("deadline"), (x) => `Deadline ${x}`);
    addWas(old("amount"));
  } else if (item.kind === "commitment") {
    bits.push(`${str(p.frequency)}, ${String(p.duration_min)} min`);
    addWas(old("frequency"));
    addWas(old("duration_min"), (x) => `${x} min`);
  } else {
    if (p.deadline || p.due) bits.push(`Due ${str(p.deadline || p.due)}`);
    addWas(old("deadline"), (x) => `Due ${x}`);
    addWas(old("due"), (x) => `Due ${x}`);
  }
  const ms = msList(p.milestones);
  const oldMs = prev && msKey(prev.milestones) !== msKey(p.milestones) ? msList(prev.milestones) : null;
  const notes = str(p.notes);
  const oldNotes = old("notes");
  return (
    <>
      {bits.length > 0 && <p className="text-sm text-muted">{bits.join(" · ")}</p>}
      {was.map((w, i) => (
        <Was key={i}>{w}</Was>
      ))}
      {notes && <p className="text-sm text-muted break-words">{notes}</p>}
      {oldNotes !== undefined && <Was>{str(oldNotes) || "(empty)"}</Was>}
      {ms.length > 0 && (
        <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted marker:text-border-strong">
          {ms.map((m, i) => (
            <li key={i}>
              {m.title} ({m.due})
            </li>
          ))}
        </ul>
      )}
      {oldMs && <Was>{msText(oldMs) || "(none)"}</Was>}
    </>
  );
}

export function ReviewPanel({ documentId }: { documentId: string }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const url = `/api/documents/${documentId}/review`;

  const focusId = useRef<string | null>(null);
  const setFocusId = (id: string) => {
    focusId.current = id;
    setTick((n) => n + 1);
  };
  const [, setTick] = useState(0);
  const [attempt, setAttempt] = useState(0);

  const apply = useCallback((r: Review) => setReview(r), []);

  // After a decision the clicked button unmounts; put focus on the item row (or the summary) instead of <body>.
  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  });

  useEffect(() => {
    let live = true;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not load the review.");
        return (await res.json()) as Review;
      })
      .then((r) => live && apply(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [url, apply, attempt]);

  async function post(body: unknown, focusTarget: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Could not save that decision.");
      apply((await res.json()) as Review);
      setEditing(null);
      setFocusId(focusTarget);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!review) {
    return error ? (
      <div role="alert" className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
        <span>{error}</span>
        <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" onClick={() => (setError(null), setAttempt((n) => n + 1))}>
          Retry
        </Button>
      </div>
    ) : (
      <p role="status" className="p-4 text-muted md:p-5">
        Loading…
      </p>
    );
  }
  const pending = review.items.filter((i) => i.status === "pending");
  const hasNew = pending.some((i) => i.change === "new");
  const btn = "min-h-11 md:min-h-8";

  const counts = { new: 0, changed: 0, removed: 0 };
  for (const i of pending) if (i.change !== "same") counts[i.change]++;

  return (
    <div className="flex flex-col">
      {review.items.length > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 md:px-5">
          <p id="review-summary" tabIndex={-1} aria-live="polite" className="rounded-sm text-sm text-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
            {pending.length === 0
              ? "All reviewed"
              : `${pending.length} to review · ${counts.new} new · ${counts.changed} changed · ${counts.removed} removed`}
          </p>
          <Button size="sm" className={btn} disabled={busy || !hasNew} onClick={() => post({ acceptAllNew: true }, "review-summary")}>
            Accept all new
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-6 p-4 md:p-5">
        {review.extraction?.error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            Reading this document failed: {review.extraction.error}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {review.items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-muted">
            Nothing to review for this document.
          </p>
        ) : (
          GROUPS.map((g) => {
            const items = review.items.filter((i) => i.kind === g.kind);
            if (!items.length) return null;
            return (
              <section key={g.kind} className="flex flex-col gap-2">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-lg font-semibold">{g.title}</h2>
                  <span className="text-sm text-muted">
                    {items.length}
                  </span>
                </div>
                <ul className="flex flex-col gap-2">
                  {items.map((it) => {
                    const badge = BADGE[it.change];
                    const done = it.status !== "pending";
                    const title = str(it.payload[field(it.kind)]);
                    const save = () =>
                      post(
                        { decisions: [{ itemId: it.id, action: "edit", payload: { ...it.payload, [field(it.kind)]: draft } }] },
                        `review-item-${it.id}`,
                      );
                    return (
                      <li
                        key={it.id}
                        id={`review-item-${it.id}`}
                        tabIndex={-1}
                        className="flex flex-col gap-2 rounded-xl border border-border bg-surface-2/40 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {badge && (
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
                          )}
                          {done && (
                            <span className="inline-flex items-center gap-1 text-xs text-muted">
                              {it.status === "accepted" ? (
                                <CheckIcon className="size-3" aria-hidden />
                              ) : it.status === "rejected" ? (
                                <XIcon className="size-3" aria-hidden />
                              ) : null}
                              {STATUS_LABEL[it.status]}
                            </span>
                          )}
                        </div>
                        {editing === it.id ? (
                          <Input
                            aria-label={`Edit ${title}`}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !busy && draft.trim()) {
                                e.preventDefault();
                                void save();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditing(null);
                                setFocusId(`review-item-${it.id}`);
                              }
                            }}
                            autoFocus
                            className="min-h-11 md:min-h-9"
                          />
                        ) : (
                          <>
                            <h3 className={`font-medium break-words ${it.change === "removed" ? "text-muted line-through" : ""}`}>
                              {title}
                            </h3>
                            {it.change === "changed" && it.previous && !same(it.previous[field(it.kind)], it.payload[field(it.kind)]) && (
                              <Was>{str(it.previous[field(it.kind)]) || "(empty)"}</Was>
                            )}
                            {it.change === "removed" && <p className="text-sm text-muted">No longer in the document</p>}
                            <Detail item={it} />
                          </>
                        )}
                        {it.status === "pending" && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {editing === it.id ? (
                              <>
                                <Button
                                  size="sm"
                                  className={btn}
                                  disabled={busy || !draft.trim()}
                                  onClick={() => void save()}
                                >
                                  Save
                                </Button>
                                <Button size="sm" variant="ghost" className={btn} onClick={() => (setEditing(null), setFocusId(`review-item-${it.id}`))}>
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  size="sm"
                                  className={btn}
                                  disabled={busy}
                                  onClick={() => post({ decisions: [{ itemId: it.id, action: "accept" }] }, `review-item-${it.id}`)}
                                >
                                  {it.change === "removed" ? "Remove from planner" : "Accept"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className={btn}
                                  disabled={busy}
                                  onClick={() => post({ decisions: [{ itemId: it.id, action: "reject" }] }, `review-item-${it.id}`)}
                                >
                                  Reject
                                </Button>
                                {it.change !== "removed" && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className={btn}
                                    disabled={busy}
                                    onClick={() => {
                                      setEditing(it.id);
                                      setDraft(str(it.payload[field(it.kind)]));
                                    }}
                                  >
                                    Edit
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
