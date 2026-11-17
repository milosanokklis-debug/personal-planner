"use client";

import * as React from "react";
import { Dialog } from "radix-ui";
import { Plus, Target } from "lucide-react";
import { useRouter } from "next/navigation";

import { failure, JSON_HEADERS } from "@/components/calendar/api-failure";
import { isoToLocal, localToIso, MIN_MS } from "@/components/calendar/edit-time";
import { Panel } from "@/components/calendar/event-detail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export const FIELD = "pointer-coarse:h-11";

/** Default block window: the next whole hour today, or 9 AM on another day. */
function defaultWindow(date: string, today: string): { start: string; end: string } {
  let start = `${date}T09:00`;
  if (date === today) {
    const next = Math.ceil((Date.now() + MIN_MS) / 3_600_000) * 3_600_000;
    const local = isoToLocal(next);
    start = local.slice(0, 10) === date ? local : `${date}T23:00`;
  }
  const end = isoToLocal(Date.parse(`${start}:00Z`) + 3_600_000);
  return { start, end: end.slice(0, 10) === start.slice(0, 10) ? end : `${date}T23:59` };
}

function NewBlockDialog({ date, today, onClose }: { date: string; today: string; onClose: () => void }) {
  const router = useRouter();
  const uid = React.useId();
  const [init] = React.useState(() => defaultWindow(date, today));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = String(f.get("title") ?? "").trim();
    const start = localToIso(String(f.get("start") ?? ""));
    const end = localToIso(String(f.get("end") ?? ""));
    if (!title) return setError("Enter a title.");
    if (!start || !end) return setError("Enter a start and end time.");
    if (Date.parse(end) <= Date.parse(start)) return setError("The end must be after the start.");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/planner/sessions", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ title, start, end }) });
      if (!res.ok) return setError(await failure(res, "Could not create this block."));
      router.refresh();
      onClose();
    } catch {
      setError("Could not create this block.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Panel title="New block" description="Times are Eastern. Blocks you add are locked in place.">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <Field id={`${uid}-title`} label="Title">
            <Input id={`${uid}-title`} name="title" required maxLength={120} autoComplete="off" autoFocus className={FIELD} aria-invalid={error ? true : undefined} aria-describedby={error ? `${uid}-error` : undefined} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id={`${uid}-start`} label="Start">
              <Input id={`${uid}-start`} name="start" type="datetime-local" step={900} required defaultValue={init.start} className={FIELD} />
            </Field>
            <Field id={`${uid}-end`} label="End">
              <Input id={`${uid}-end`} name="end" type="datetime-local" step={900} required defaultValue={init.end} className={FIELD} />
            </Field>
          </div>
          {error && (
            <p id={`${uid}-error`} role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} className="pointer-coarse:h-11">
              Create block
            </Button>
          </div>
        </form>
      </Panel>
    </Dialog.Root>
  );
}

function AddGoalDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const uid = React.useId();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Set once the goal is saved, so a retry only re-runs the planner.
  const saved = React.useRef(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = String(f.get("title") ?? "").trim();
    const raw = String(f.get("minutes") ?? "").trim();
    if (!title) return setError("Enter a title.");
    const minutes = raw === "" ? null : Number(raw);
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 720)) return setError("Weekly minutes must be a whole number from 5 to 720.");
    setBusy(true);
    setError(null);
    try {
      if (!saved.current) {
        const body = minutes === null ? { kind: "personal", title } : { kind: "personal", title, duration_min: minutes, frequency: "weekly" };
        const res = await fetch("/api/goals", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
        if (!res.ok) return setError(await failure(res, "Could not save this goal."));
        saved.current = true;
      }
      // Re-plan so the new goal gets blocks; the goal is saved either way.
      const run = await fetch("/api/runs", { method: "POST" }).catch(() => null);
      router.refresh();
      if (!run?.ok) return setError("Goal saved, but planning did not finish. Save again to retry planning.");
      // A run that found another one in flight is recorded as "skipped": not a failure, but not planned yet.
      const runId = (await run.json().catch(() => null))?.runId;
      const list = runId ? await fetch("/api/runs").then((r) => r.json()).catch(() => null) : null;
      const skipped = list?.runs?.find((r: { id: string }) => r.id === runId)?.status === "skipped";
      if (skipped) setError("Goal saved. Planning is already running; your week will update when it finishes.");
      else onClose();
    } catch {
      setError("Could not save this goal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <Panel title="Add goal" description="The planner will fit it into your week.">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <Field id={`${uid}-title`} label="Title">
            <Input id={`${uid}-title`} name="title" required maxLength={120} autoComplete="off" autoFocus className={FIELD} aria-describedby={error ? `${uid}-error` : undefined} />
          </Field>
          <Field id={`${uid}-min`} label="Weekly minutes (optional)">
            <Input id={`${uid}-min`} name="minutes" type="number" inputMode="numeric" min={5} max={720} step={1} className={FIELD} />
          </Field>
          {error && (
            <p id={`${uid}-error`} role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} className="pointer-coarse:h-11">
              {busy ? "Planning…" : "Save goal"}
            </Button>
          </div>
        </form>
      </Panel>
    </Dialog.Root>
  );
}

/** "New block" and "Add goal" controls for the calendar toolbar. */
export function CalendarActions({ date, today }: { date: string; today: string }) {
  const [open, setOpen] = React.useState<"block" | "goal" | null>(null);
  const close = React.useCallback(() => setOpen(null), []);
  return (
    <>
      <Button variant="outline" className="min-h-9 rounded-pill pointer-coarse:min-h-11" onClick={() => setOpen("block")}>
        <Plus aria-hidden="true" data-icon="inline-start" />
        New block
      </Button>
      <Button variant="outline" className="min-h-9 rounded-pill pointer-coarse:min-h-11" onClick={() => setOpen("goal")}>
        <Target aria-hidden="true" data-icon="inline-start" />
        Add goal
      </Button>
      {open === "block" && <NewBlockDialog date={date} today={today} onClose={close} />}
      {open === "goal" && <AddGoalDialog onClose={close} />}
    </>
  );
}
