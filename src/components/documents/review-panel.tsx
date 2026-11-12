"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Kind = "goal" | "scholarship" | "todo" | "commitment" | "profile_fact";
interface Item {
  id: string;
  kind: Kind;
  change: "new" | "changed" | "removed" | "same";
  status: "pending" | "accepted" | "rejected" | "superseded";
  payload: Record<string, unknown>;
}
interface Review {
  document: { id: string; title: string };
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
const BADGE = { new: "New", changed: "Changed", removed: "Removed", same: "" } as const;
const field = (k: Kind) => (k === "profile_fact" ? "text" : "title");
const str = (v: unknown) => (typeof v === "string" ? v : "");

function Detail({ item }: { item: Item }) {
  const p = item.payload;
  const bits: string[] = [];
  if (item.kind === "scholarship") {
    if (p.deadline) bits.push(`Deadline ${str(p.deadline)}`);
    if (p.amount) bits.push(str(p.amount));
  } else if (item.kind === "commitment") {
    bits.push(`${str(p.frequency)}, ${String(p.duration_min)} min`);
  } else if (p.deadline || p.due) bits.push(`Due ${str(p.deadline || p.due)}`);
  const ms = Array.isArray(p.milestones) ? (p.milestones as { title?: string; due?: string }[]) : [];
  return (
    <>
      {bits.length > 0 && <p className="text-sm text-muted">{bits.join(" · ")}</p>}
      {ms.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-sm text-muted">
          {ms.map((m, i) => (
            <li key={i}>
              {m.title} ({m.due})
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ReviewPanel({ documentId, onChange }: { documentId: string; onChange?: (pending: number) => void }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const url = `/api/documents/${documentId}/review`;

  const apply = useCallback(
    (r: Review) => {
      setReview(r);
      onChange?.(r.items.filter((i) => i.status === "pending").length);
    },
    [onChange],
  );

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
  }, [url, apply]);

  async function post(body: unknown) {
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
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!review) {
    return error ? (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    ) : (
      <p className="text-muted">Loading…</p>
    );
  }
  const pending = review.items.filter((i) => i.status === "pending");
  const hasNew = pending.some((i) => i.change === "new");
  const btn = "min-h-11 md:min-h-8";

  return (
    <div className="flex flex-col gap-6">
      {review.extraction?.error && (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          Reading this document failed: {review.extraction.error}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {review.items.length === 0 ? (
        <p className="text-muted">Nothing to review for this document.</p>
      ) : (
        <>
          <div>
            <Button size="sm" className={btn} disabled={busy || !hasNew} onClick={() => post({ acceptAllNew: true })}>
              Accept all new
            </Button>
          </div>
          {GROUPS.map((g) => {
            const items = review.items.filter((i) => i.kind === g.kind);
            if (!items.length) return null;
            return (
              <section key={g.kind} className="flex flex-col gap-2">
                <h2 className="text-lg font-semibold">{g.title}</h2>
                <ul className="flex flex-col gap-2">
                  {items.map((it) => (
                    <li key={it.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {BADGE[it.change] && (
                          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">
                            {BADGE[it.change]}
                          </span>
                        )}
                        {it.status !== "pending" && <span className="text-xs text-muted">{it.status}</span>}
                      </div>
                      {editing === it.id ? (
                        <Input
                          aria-label="Edit item"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          className="min-h-11 md:min-h-9"
                        />
                      ) : (
                        <>
                          <h3 className="font-medium">{str(it.payload[field(it.kind)])}</h3>
                          <Detail item={it} />
                        </>
                      )}
                      {it.status === "pending" && (
                        <div className="flex flex-wrap gap-2">
                          {editing === it.id ? (
                            <>
                              <Button
                                size="sm"
                                className={btn}
                                disabled={busy || !draft.trim()}
                                onClick={() =>
                                  post({
                                    decisions: [
                                      { itemId: it.id, action: "edit", payload: { ...it.payload, [field(it.kind)]: draft } },
                                    ],
                                  })
                                }
                              >
                                Save
                              </Button>
                              <Button size="sm" variant="ghost" className={btn} onClick={() => setEditing(null)}>
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                className={btn}
                                disabled={busy}
                                onClick={() => post({ decisions: [{ itemId: it.id, action: "accept" }] })}
                              >
                                Accept
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className={btn}
                                disabled={busy}
                                onClick={() => post({ decisions: [{ itemId: it.id, action: "reject" }] })}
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
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
