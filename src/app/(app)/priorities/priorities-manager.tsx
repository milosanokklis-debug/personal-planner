"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type PriorityItem = { id: string; name: string; area: string; weight: number; rank: number; notes?: string | null };
type Res = { ok: boolean; data: Record<string, unknown> };

const AREAS = ["school", "job", "health", "scholarships", "social", "custom"] as const;
const AREA_LABEL: Record<string, string> = { school: "School", job: "Job", health: "Health", scholarships: "Scholarships", social: "Social", custom: "Custom" };
const areaLabel = (a: string) => AREA_LABEL[a] ?? a;
const WEIGHTS = [1, 2, 3, 4, 5];
const FAIL = "Could not save. Check your connection and try again.";

const selectCls =
  "h-10 rounded-md border border-input bg-surface px-3 text-base md:text-md text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50";
const areaCls =
  "min-h-16 w-full rounded-md border border-input bg-surface px-3 py-2 text-base md:text-md text-foreground outline-none placeholder:text-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";
const btn = "h-10 min-w-10";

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

const errText = (d: Record<string, unknown>) => (typeof d.error === "string" && d.error !== "network" ? d.error : FAIL);

function Err({ msg }: { msg: string | null }) {
  return msg ? (
    <p role="alert" className="text-md text-danger">
      {msg}
    </p>
  ) : null;
}

function PriorityRow({
  p,
  first,
  last,
  moving,
  onMove,
  onPatch,
  onRemove,
}: {
  p: PriorityItem;
  first: boolean;
  last: boolean;
  moving: boolean;
  onMove: (id: string, dir: -1 | 1) => Promise<string | null>;
  onPatch: (id: string, patch: Partial<PriorityItem>) => void;
  onRemove: (id: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "confirm">("view");
  const [notes, setNotes] = useState(p.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const deleteBtn = useRef<HTMLButtonElement>(null);
  const keepBtn = useRef<HTMLButtonElement>(null);
  const prev = useRef(mode);
  const url = `/api/priorities/${p.id}`;

  useEffect(() => {
    const was = prev.current;
    prev.current = mode;
    if (was === mode) return;
    if (mode === "confirm") keepBtn.current?.focus();
    else deleteBtn.current?.focus();
  }, [mode]);

  async function run(fn: () => Promise<Res>, ok: (r: Res) => void) {
    setBusy(true);
    setError(null);
    setSaved(false);
    const r = await fn();
    setBusy(false);
    if (r.ok) ok(r);
    else setError(errText(r.data));
  }

  const setWeight = (weight: number) => !busy && run(() => call(url, "PATCH", { weight }), () => onPatch(p.id, { weight }));
  const saveNotes = () => {
    if (busy || notes === (p.notes ?? "")) return;
    return run(() => call(url, "PATCH", { notes }), () => {
      onPatch(p.id, { notes });
      setSaved(true);
    });
  };
  const del = () => run(() => call(url, "DELETE"), () => onRemove(p.id));
  const move = async (dir: -1 | 1) => {
    setBusy(true);
    setError(null);
    const msg = await onMove(p.id, dir);
    setBusy(false);
    if (msg) setError(msg);
  };

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 break-words text-md font-medium">{p.name}</p>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-sm text-muted">{areaLabel(p.area)}</span>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`weight-${p.id}`}>Weight</Label>
          <select
            id={`weight-${p.id}`}
            aria-label={`Weight: ${p.name}`}
            value={p.weight}
            onChange={(e) => setWeight(Number(e.target.value))}
            className={selectCls}
          >
            {WEIGHTS.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className={btn} disabled={busy || moving || first} aria-label={`Move up: ${p.name}`} data-move={`up-${p.id}`} onClick={() => move(-1)}>
            Up
          </Button>
          <Button variant="outline" className={btn} disabled={busy || moving || last} aria-label={`Move down: ${p.name}`} data-move={`down-${p.id}`} onClick={() => move(1)}>
            Down
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`notes-${p.id}`}>Notes</Label>
        <textarea
          id={`notes-${p.id}`}
          aria-label={`Notes: ${p.name}`}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setSaved(false);
          }}
          onBlur={saveNotes}
          className={areaCls}
        />
        {saved && (
          <p role="status" className="text-md text-success">
            Saved
          </p>
        )}
      </div>
      {mode === "confirm" ? (
        <div
          role="alertdialog"
          aria-label={`Delete priority: ${p.name}`}
          onKeyDown={(e) => e.key === "Escape" && setMode("view")}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-md text-muted">Delete this priority?</span>
          <Button variant="destructive" className="h-10" disabled={busy} onClick={del}>
            {busy ? "Deleting…" : "Delete"}
          </Button>
          <Button ref={keepBtn} variant="outline" className="h-10" disabled={busy} onClick={() => setMode("view")}>
            Keep
          </Button>
        </div>
      ) : (
        <div>
          <Button ref={deleteBtn} variant="ghost" className="h-10" aria-label={`Delete: ${p.name}`} onClick={() => setMode("confirm")}>
            Delete
          </Button>
        </div>
      )}
      <Err msg={error} />
    </li>
  );
}

function AddPriority({ onAdded }: { onAdded: (p: PriorityItem) => void }) {
  const [name, setName] = useState("");
  const [area, setArea] = useState<string>("school");
  const [weight, setWeight] = useState(3);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { name: name.trim(), area, weight };
    if (notes.trim()) body.notes = notes.trim();
    const r = await call("/api/priorities", "POST", body);
    setBusy(false);
    const created = r.data.priority as PriorityItem | undefined;
    if (!r.ok || !created) return setError(errText(r.data));
    onAdded(created);
    setName("");
    setNotes("");
  }

  return (
    <form onSubmit={submit} aria-label="Add priority" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="new-priority-name">Name</Label>
        <Input id="new-priority-name" className="h-10" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Finish thesis draft" />
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-priority-area">Area</Label>
          <select id="new-priority-area" value={area} onChange={(e) => setArea(e.target.value)} className={selectCls}>
            {AREAS.map((a) => (
              <option key={a} value={a}>
                {areaLabel(a)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-priority-weight">Weight (1 to 5)</Label>
          <select id="new-priority-weight" value={weight} onChange={(e) => setWeight(Number(e.target.value))} className={selectCls}>
            {WEIGHTS.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="new-priority-notes">Notes (optional)</Label>
        <textarea id="new-priority-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className={areaCls} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="h-10" disabled={busy || !name.trim()} aria-describedby={!name.trim() ? "add-priority-hint" : undefined}>
          {busy ? "Adding…" : "Add priority"}
        </Button>
        {!name.trim() && (
          <p id="add-priority-hint" className="text-sm text-muted">
            Enter a name to add a priority.
          </p>
        )}
      </div>
      <Err msg={error} />
    </form>
  );
}

export function PrioritiesManager({ initialPriorities }: { initialPriorities: PriorityItem[] }) {
  const [items, setItems] = useState<PriorityItem[]>(() => [...initialPriorities].sort((a, b) => a.rank - b.rank));
  const head = useRef<HTMLHeadingElement>(null);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const [moving, setMoving] = useState(false);
  const refocus = useRef<{ id: string; dir: "up" | "down" } | "head" | null>(null);

  useEffect(() => {
    const f = refocus.current;
    if (!f) return;
    refocus.current = null;
    if (f === "head") return head.current?.focus();
    const find = (d: string) => document.querySelector<HTMLButtonElement>(`[data-move="${d}-${f.id}"]`);
    const same = find(f.dir);
    (same && !same.disabled ? same : find(f.dir === "up" ? "down" : "up"))?.focus();
  }, [items]);

  const patch = (id: string, p: Partial<PriorityItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const remove = (id: string) => {
    refocus.current = "head";
    setItems((xs) => xs.filter((x) => x.id !== id));
  };

  async function move(id: string, dir: -1 | 1): Promise<string | null> {
    if (moving) return null;
    const cur = itemsRef.current;
    const i = cur.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return null;
    const next = [...cur];
    [next[i], next[j]] = [next[j], next[i]];
    setMoving(true);
    const r = await call("/api/priorities", "PATCH", { order: next.map((x) => x.id) });
    setMoving(false);
    if (!r.ok) return errText(r.data);
    refocus.current = { id, dir: dir < 0 ? "up" : "down" };
    // Rebuild from the latest state so edits made during the request survive.
    const latest = new Map(itemsRef.current.map((x) => [x.id, x]));
    setItems(next.map((x, k) => ({ ...(latest.get(x.id) ?? x), rank: k + 1 })));
    return null;
  }

  const h2 = "text-lg font-semibold outline-none";

  return (
    <>
      <Card>
        <CardHeader>
          <h2 ref={head} tabIndex={-1} className={h2}>
            Your priorities
          </h2>
          <CardDescription>
            Weight says how much an item matters. Rank orders items within a category only; it never moves an item across categories.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-md text-muted">
              No priorities yet. Add one below and the planner will weigh it.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border" aria-label="Priorities in rank order">
              {items.map((p, i) => (
                <PriorityRow key={p.id} p={p} first={i === 0} last={i === items.length - 1} moving={moving} onMove={move} onPatch={patch} onRemove={remove} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className={h2}>Add priority</h2>
        </CardHeader>
        <CardContent>
          <AddPriority onAdded={(p) => setItems((xs) => [...xs, p])} />
        </CardContent>
      </Card>
    </>
  );
}
