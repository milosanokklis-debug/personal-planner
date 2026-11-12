"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type MemoryKind = "decision" | "boundary" | "preference";
export type MemoryItem = { id: string; kind: MemoryKind; content: string; pinned: number; source: string; status: string };
export type NoWork = { days: number[]; start: string; end: string };
export type BoundariesValue = { sleepStart: string; sleepEnd: string; noWork: NoWork[]; bufferMin: number };
type Res = { ok: boolean; data: Record<string, unknown> };

const KIND_LABEL: Record<MemoryKind, string> = { decision: "Decision", boundary: "Boundary", preference: "Preference" };
const KINDS = Object.keys(KIND_LABEL) as MemoryKind[];
const GROUP_LABEL: Record<MemoryKind, string> = { decision: "Decisions", boundary: "Boundaries", preference: "Preferences" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX = 500;
const MAX_BUFFER = 120;

const selectCls =
  "h-9 rounded-md border border-input bg-surface px-3 text-base md:text-md text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50";

async function call(url: string, method: string, body?: unknown): Promise<Res> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "network" } };
  }
}

const errText = (d: Record<string, unknown>) =>
  d.error === "invalid-content"
    ? `Content must be 1 to ${MAX} characters.`
    : d.error === "network"
      ? "Could not save. Check your connection and try again."
      : "Could not save. Check your connection and try again.";

function Err({ msg }: { msg: string | null }) {
  return msg ? (
    <p role="alert" className="text-md text-danger">
      {msg}
    </p>
  ) : null;
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<Res>, ok: (r: Res) => void, fail?: (d: Record<string, unknown>) => string) {
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (r.ok) ok(r);
    else setError((fail ?? errText)(r.data));
  }
  return { busy, error, setError, run };
}

function Counter({ id, n }: { id: string; n: number }) {
  return (
    <p id={id} className="text-sm text-subtle">
      {n}/{MAX}
    </p>
  );
}

const rowBtn = "min-h-11 md:min-h-0";

function KindSelect({ id, value, onChange, label }: { id: string; value: MemoryKind; onChange: (k: MemoryKind) => void; label: string }) {
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as MemoryKind)} className={selectCls}>
      {KINDS.map((k) => (
        <option key={k} value={k}>
          {KIND_LABEL[k]}
        </option>
      ))}
    </select>
  );
}

function ProposalRow({ m, onDone }: { m: MemoryItem; onDone: (id: string, status: "active" | "rejected") => void }) {
  const { busy, error, run } = useRun();
  const act = (status: "active" | "rejected") =>
    run(
      () => call(`/api/planner/memories/${m.id}`, "PATCH", { status }),
      () => onDone(m.id, status),
      (d) => (d.error === "not-proposed" ? "This proposal was already handled. Reload the page." : errText(d)),
    );
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <p className="min-w-0 break-words text-md">{m.content}</p>
      <p className="text-sm text-subtle">{KIND_LABEL[m.kind]}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className={rowBtn} disabled={busy} onClick={() => act("active")} aria-label={`Accept proposal: ${m.content}`}>
          Accept
        </Button>
        <Button size="sm" className={rowBtn} variant="outline" disabled={busy} onClick={() => act("rejected")} aria-label={`Reject proposal: ${m.content}`}>
          Reject
        </Button>
      </div>
      <Err msg={error} />
    </li>
  );
}

function MemoryRow({
  m,
  showKind,
  onChange,
  onRemove,
}: {
  m: MemoryItem;
  showKind?: boolean;
  onChange: (id: string, patch: Partial<MemoryItem>) => void;
  onRemove: (id: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [content, setContent] = useState(m.content);
  const [kind, setKind] = useState<MemoryKind>(m.kind);
  const { busy, error, setError, run } = useRun();
  const prev = useRef(mode);
  const inputRef = useRef<HTMLInputElement>(null);
  const editBtn = useRef<HTMLButtonElement>(null);
  const deleteBtn = useRef<HTMLButtonElement>(null);
  const keepBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const was = prev.current;
    prev.current = mode;
    if (was === mode) return;
    if (mode === "edit") inputRef.current?.focus();
    else if (mode === "confirm") keepBtn.current?.focus();
    else if (was === "edit") editBtn.current?.focus();
    else if (was === "confirm") deleteBtn.current?.focus();
  }, [mode]);

  const url = `/api/planner/memories/${m.id}`;
  const pin = () => run(() => call(url, "PATCH", { pinned: !m.pinned }), () => onChange(m.id, { pinned: m.pinned ? 0 : 1 }));
  const save = () =>
    run(
      () => call(url, "PATCH", { content: content.trim(), kind }),
      () => {
        onChange(m.id, { content: content.trim(), kind });
        setMode("view");
      },
    );
  const del = () => run(() => call(url, "DELETE"), () => onRemove(m.id));
  const cls = "flex flex-col gap-2 py-3 first:pt-0 last:pb-0";

  if (mode === "edit") {
    return (
      <li className={cls}>
        <Label htmlFor={`edit-${m.id}`}>Edit memory</Label>
        <Input ref={inputRef} id={`edit-${m.id}`} value={content} maxLength={MAX} aria-describedby={`edit-count-${m.id}`} onChange={(e) => setContent(e.target.value)} />
        <Counter id={`edit-count-${m.id}`} n={content.length} />
        <div className="flex flex-wrap items-center gap-2">
          <KindSelect id={`kind-${m.id}`} label="Kind" value={kind} onChange={setKind} />
          <Button size="sm" className={rowBtn} disabled={busy || !content.trim()} onClick={save}>
            Save
          </Button>
          <Button
            size="sm"
            className={rowBtn}
            variant="outline"
            disabled={busy}
            onClick={() => {
              setMode("view");
              setContent(m.content);
              setKind(m.kind);
              setError(null);
            }}
          >
            Cancel
          </Button>
        </div>
        <Err msg={error} />
      </li>
    );
  }

  return (
    <li className={cls}>
      <p className="min-w-0 break-words text-md">{m.content}</p>
      {showKind && <p className="text-sm text-subtle">{KIND_LABEL[m.kind]}</p>}
      {mode === "confirm" ? (
        <div
          role="alertdialog"
          aria-label={`Delete memory: ${m.content}`}
          onKeyDown={(e) => e.key === "Escape" && setMode("view")}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-md text-muted">Delete this memory?</span>
          <Button size="sm" className={rowBtn} variant="destructive" disabled={busy} onClick={del}>
            {busy ? "Deleting…" : "Delete"}
          </Button>
          <Button ref={keepBtn} size="sm" className={rowBtn} variant="outline" disabled={busy} onClick={() => setMode("view")}>
            Keep
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className={rowBtn}
            variant={m.pinned ? "secondary" : "ghost"}
            aria-pressed={!!m.pinned}
            aria-label={`Pin: ${m.content}`}
            disabled={busy}
            onClick={pin}
          >
            {m.pinned ? "Pinned" : "Pin"}
          </Button>
          <Button ref={editBtn} size="sm" className={rowBtn} variant="ghost" onClick={() => setMode("edit")} aria-label={`Edit: ${m.content}`}>
            Edit
          </Button>
          <Button ref={deleteBtn} size="sm" className={rowBtn} variant="ghost" onClick={() => setMode("confirm")} aria-label={`Delete: ${m.content}`}>
            Delete
          </Button>
        </div>
      )}
      <Err msg={error} />
    </li>
  );
}

function AddMemory({ onAdded }: { onAdded: (m: MemoryItem) => void }) {
  const [content, setContent] = useState("");
  const [kind, setKind] = useState<MemoryKind>("preference");
  const { busy, error, setError, run } = useRun();
  function submit(e: React.FormEvent) {
    e.preventDefault();
    return run(
      () => call("/api/planner/memories", "POST", { kind, content: content.trim() }),
      (r) => {
        if (!r.data.memory) return setError(errText({}));
        onAdded(r.data.memory as MemoryItem);
        setContent("");
      },
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="new-memory">What should the planner remember?</Label>
        <Input id="new-memory" value={content} maxLength={MAX} aria-describedby="new-memory-count" onChange={(e) => setContent(e.target.value)} placeholder="e.g. No meetings before 10am" />
        <Counter id="new-memory-count" n={content.length} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-kind">Kind</Label>
          <KindSelect id="new-kind" label="Kind" value={kind} onChange={setKind} />
        </div>
        <Button type="submit" disabled={busy || !content.trim()}>
          {busy ? "Adding…" : "Add memory"}
        </Button>
      </div>
      <Err msg={error} />
    </form>
  );
}

function BoundariesForm({ initial }: { initial: BoundariesValue }) {
  const [b, setB] = useState<BoundariesValue>(initial);
  const { busy, error, setError, run } = useRun();
  const [saved, setSaved] = useState(false);
  const [bufferText, setBufferText] = useState(String(initial.bufferMin));
  const edit = (patch: Partial<BoundariesValue>) => {
    setB((p) => ({ ...p, ...patch }));
    setSaved(false);
  };
  const editRow = (i: number, patch: Partial<NoWork>) => edit({ noWork: b.noWork.map((w, j) => (j === i ? { ...w, ...patch } : w)) });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (bufferText.trim() === "") return setError("Enter a buffer between 0 and 120 minutes.");
    return run(
      () => call("/api/planner/boundaries", "PUT", b),
      () => setSaved(true),
      (d) => (d.error === "invalid-boundaries" ? "Check the times and buffer (0 to 120 minutes)." : errText(d)),
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="sleep-start">Sleep starts</Label>
          <Input id="sleep-start" type="time" value={b.sleepStart} onChange={(e) => edit({ sleepStart: e.target.value })} className="w-32" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sleep-end">Sleep ends</Label>
          <Input id="sleep-end" type="time" value={b.sleepEnd} onChange={(e) => edit({ sleepEnd: e.target.value })} className="w-32" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="buffer">Buffer (minutes)</Label>
          <Input
            id="buffer"
            type="number"
            min={0}
            max={MAX_BUFFER}
            step={1}
            value={bufferText}
            onChange={(e) => {
              setBufferText(e.target.value);
              const n = Number(e.target.value);
              if (e.target.value.trim() !== "" && Number.isFinite(n)) edit({ bufferMin: Math.min(MAX_BUFFER, Math.max(0, Math.trunc(n))) });
            }}
            onBlur={() => setBufferText(String(b.bufferMin))}
            className="w-32"
          />
        </div>
      </div>

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-md font-medium">No-work hours</legend>
        {b.noWork.length === 0 && <p className="text-md text-muted">No blocked hours yet.</p>}
        {b.noWork.map((w, i) => (
          <div key={i} className="flex flex-col gap-3 border-t border-border pt-3">
            <div role="group" aria-label={`Days for no-work window ${i + 1}`} className="flex flex-wrap gap-x-3 gap-y-2">
              {DAYS.map((d, n) => (
                <label key={d} className="flex items-center gap-1.5 text-md">
                  <input
                    type="checkbox"
                    className="size-4 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    checked={w.days.includes(n)}
                    onChange={(e) => editRow(i, { days: e.target.checked ? [...w.days, n].sort() : w.days.filter((x) => x !== n) })}
                  />
                  {d}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`nw-start-${i}`}>From</Label>
                <Input id={`nw-start-${i}`} type="time" value={w.start} onChange={(e) => editRow(i, { start: e.target.value })} className="w-32" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`nw-end-${i}`}>To</Label>
                <Input id={`nw-end-${i}`} type="time" value={w.end} onChange={(e) => editRow(i, { end: e.target.value })} className="w-32" />
              </div>
              <Button size="sm" className={rowBtn} variant="ghost" aria-label={`Remove no-work window ${i + 1}`} onClick={() => edit({ noWork: b.noWork.filter((_, j) => j !== i) })}>
                Remove window {i + 1}
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="outline"
            className={rowBtn}
            disabled={b.noWork.length >= 20}
            onClick={() => edit({ noWork: [...b.noWork, { days: [1, 2, 3, 4, 5], start: "12:00", end: "13:00" }] })}
          >
            Add no-work window
          </Button>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save boundaries"}
        </Button>
        {saved && (
          <p role="status" className="text-md text-success">
            Saved
          </p>
        )}
      </div>
      <Err msg={error} />
    </form>
  );
}

export function MemoryManager({ initialMemories, initialBoundaries }: { initialMemories: MemoryItem[]; initialBoundaries: BoundariesValue }) {
  const [items, setItems] = useState<MemoryItem[]>(initialMemories);
  const proposedHead = useRef<HTMLHeadingElement>(null);
  const memoriesHead = useRef<HTMLHeadingElement>(null);
  const refocus = useRef(false);
  const patch = (id: string, p: Partial<MemoryItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const remove = (id: string) => {
    refocus.current = true;
    setItems((xs) => xs.filter((x) => x.id !== id));
  };
  const resolve = (id: string, status: "active" | "rejected") => {
    if (status === "active") {
      refocus.current = true;
      patch(id, { status: "active" });
    } else remove(id);
  };
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (proposedHead.current ?? memoriesHead.current)?.focus();
  }, [items]);

  const proposed = items.filter((m) => m.status === "proposed");
  const active = items.filter((m) => m.status === "active");
  const groups: { key: string; label: string; rows: MemoryItem[]; showKind?: boolean }[] = [
    { key: "pinned", label: "Pinned", rows: active.filter((m) => m.pinned), showKind: true },
    ...KINDS.map((kind) => ({ key: kind, label: GROUP_LABEL[kind], rows: active.filter((m) => !m.pinned && m.kind === kind) })),
  ].filter((g) => g.rows.length > 0);
  const h2 = "text-lg font-semibold outline-none";

  return (
    <>
      {proposed.length > 0 && (
        <Card>
          <CardHeader>
            <h2 ref={proposedHead} tabIndex={-1} className={h2}>
              Proposed by the planner
            </h2>
            <CardDescription>Accept what is true and useful; reject the rest.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border" aria-label="Proposed memories">
              {proposed.map((m) => (
                <ProposalRow key={m.id} m={m} onDone={resolve} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <h2 ref={memoriesHead} tabIndex={-1} className={h2}>
            Memories
          </h2>
          <CardDescription>Facts the planner uses when scheduling. Pinned ones come first.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {active.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-md text-muted">
              No memories yet. Add one below and the planner will use it.
            </p>
          ) : (
            groups.map((g) => (
              <section key={g.key} aria-labelledby={`group-${g.key}`} className="flex flex-col gap-2">
                <h3 id={`group-${g.key}`} className="text-md font-medium text-subtle">
                  {g.label}
                </h3>
                <ul className="flex flex-col divide-y divide-border">
                  {g.rows.map((m) => (
                    <MemoryRow key={m.id} m={m} showKind={g.showKind} onChange={patch} onRemove={remove} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className={h2}>Add memory</h2>
        </CardHeader>
        <CardContent>
          <AddMemory onAdded={(m) => setItems((xs) => [...xs, m])} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className={h2}>Boundaries</h2>
          <CardDescription>Hours the planner must keep free.</CardDescription>
        </CardHeader>
        <CardContent>
          <BoundariesForm initial={initialBoundaries} />
        </CardContent>
      </Card>
    </>
  );
}
