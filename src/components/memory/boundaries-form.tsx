"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type NoWork = { days: number[]; start: string; end: string };
export type BoundariesValue = { sleepStart: string; sleepEnd: string; noWork: NoWork[]; bufferMin: number };
type Res = { ok: boolean; data: Record<string, unknown> };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_BUFFER = 120;
const rowBtn = "min-h-11 md:min-h-0";

async function call(url: string, method: string, body: unknown): Promise<Res> {
  try {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "network" } };
  }
}

const errText = (d: Record<string, unknown>) =>
  d.error === "invalid-boundaries" ? "Check the times and buffer (0 to 120 minutes)." : "Could not save. Check your connection and try again.";

function Err({ msg }: { msg: string | null }) {
  return msg ? (
    <p role="alert" className="text-md text-danger">
      {msg}
    </p>
  ) : null;
}

export function BoundariesForm({ initial }: { initial: BoundariesValue }) {
  const [b, setB] = useState<BoundariesValue>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [bufferText, setBufferText] = useState(String(initial.bufferMin));
  const edit = (patch: Partial<BoundariesValue>) => {
    setB((p) => ({ ...p, ...patch }));
    setSaved(false);
  };
  const editRow = (i: number, patch: Partial<NoWork>) => edit({ noWork: b.noWork.map((w, j) => (j === i ? { ...w, ...patch } : w)) });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (bufferText.trim() === "") return setError("Enter a buffer between 0 and 120 minutes.");
    setBusy(true);
    setError(null);
    const r = await call("/api/planner/boundaries", "PUT", b);
    setBusy(false);
    if (r.ok) setSaved(true);
    else setError(errText(r.data));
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
