"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";
import { BoundariesEditor, DayPicker, Field, TextArea, WindowsEditor } from "./fields";
import { buildGoalPayload, emptyFormState, formStateFromGoal, type FormState } from "./payload";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { Switch } from "./switch";
import type { GoalItem } from "./types";

export const KIND_LABEL: Record<string, string> = {
  personal: "Personal",
  homework: "Homework",
  gym: "Gym",
  other: "Other",
  necessity: "Necessity",
  job: "Job",
  work: "Work",
};

const FREQ_LABEL: Record<FormState["frequencyMode"], string> = {
  none: "Unspecified",
  daily: "Daily",
  weekly: "Weekly",
  once: "Once",
  perweek: "Times per week",
};

export const PRIORITY_LABEL = ["None", "Low", "Medium", "High"];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  goal: GoalItem | null;
  defaultKind: string;
  /** Replaces the /api/goals request: gets the built payload, returns an error message or null. */
  onSave?: (payload: Record<string, unknown>) => Promise<string | null>;
};

export function GoalFormDialog({ open, onOpenChange, goal, defaultKind, onSave }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <GoalForm goal={goal} defaultKind={defaultKind} onSave={onSave} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function GoalForm({ goal, defaultKind, onSave, onDone }: { goal: GoalItem | null; defaultKind: string; onSave?: Props["onSave"]; onDone: () => void }) {
  const router = useRouter();
  const [state, setState] = React.useState<FormState>(() => (goal ? formStateFromGoal(goal) : emptyFormState(defaultKind)));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement>(null);
  React.useEffect(() => {
    if (!Object.keys(errors).length) return;
    const el =
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]") ??
      formRef.current?.querySelector<HTMLElement>("[data-invalid] button, [data-invalid] input");
    el?.focus();
    el?.scrollIntoView?.({ block: "center" });
  }, [errors]);
  const set = (patch: Partial<FormState>) => setState((s) => ({ ...s, ...patch }));
  const ERR_ID: Record<string, string> = { title: "goal-title", durationMin: "goal-duration", perWeek: "goal-perweek", deadline: "goal-deadline", notes: "goal-notes" };
  // Suggestion edits only carry title, kind, frequency, deadline and notes into the accepted item.
  const lite = !!onSave;
  const invalid = (k: string) => (errors[k] ? { "aria-invalid": true, "aria-describedby": `${ERR_ID[k]}-error` } : {});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const built = buildGoalPayload(state);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    const body = goal && built.payload.preferred_times === undefined ? { ...built.payload, preferred_times: null } : built.payload;
    setBusy(true);
    try {
      if (onSave) {
        const err = await onSave(built.payload);
        if (err) setFormError(err);
        else onDone();
        return;
      }
      const res = await fetch(goal ? `/api/goals/${goal.id}` : "/api/goals", {
        method: goal ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setFormError(data?.error ?? `Could not save (HTTP ${res.status}).`);
        return;
      }
      onDone();
      router.refresh();
    } catch {
      setFormError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col" aria-label={goal ? "Edit goal" : "Add goal"}>
      <DialogHeader>
        <DialogTitle>{goal ? "Edit goal" : "Add goal"}</DialogTitle>
        <DialogDescription>Times are Eastern. The planner reads these when it schedules your week.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="flex flex-col gap-5">
          <Field id="goal-title" label="Title" error={errors.title}>
            <Input id="goal-title" className="h-10 border-subtle" value={state.title} onChange={(e) => set({ title: e.target.value })} maxLength={200} {...invalid("title")} />
          </Field>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field id="goal-kind" label="Kind">
              <Select value={state.kind} onValueChange={(kind) => set({ kind })}>
                <SelectTrigger id="goal-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {lite ? null : (
              <Field id="goal-duration" label="Duration (minutes)" error={errors.durationMin}>
                <Input id="goal-duration" className="h-10 border-subtle" inputMode="numeric" placeholder="e.g. 45" value={state.durationMin} onChange={(e) => set({ durationMin: e.target.value })} {...invalid("durationMin")} />
              </Field>
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field id="goal-frequency" label="Frequency">
              <Select value={state.frequencyMode} onValueChange={(v) => set({ frequencyMode: v as FormState["frequencyMode"] })}>
                <SelectTrigger id="goal-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(FREQ_LABEL) as FormState["frequencyMode"][]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {FREQ_LABEL[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {state.frequencyMode === "perweek" ? (
              <Field id="goal-perweek" label="Times per week" error={errors.perWeek}>
                <Input id="goal-perweek" className="h-10 border-subtle" inputMode="numeric" value={state.perWeek} onChange={(e) => set({ perWeek: e.target.value })} {...invalid("perWeek")} />
              </Field>
            ) : null}
          </div>

          {lite ? null : (
            <Field group id="goal-days" label="Preferred days">
              <DayPicker value={state.days} onChange={(days) => set({ days })} />
            </Field>
          )}

          {lite ? null : (
            <Field group id="goal-windows" label="Preferred time windows" error={errors.windows}>
              <WindowsEditor invalid={!!errors.windows} errorId="goal-windows-error" value={state.windows} onChange={(windows) => set({ windows })} />
            </Field>
          )}

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field id="goal-deadline" label="Deadline" error={errors.deadline}>
              <Input id="goal-deadline" type="date" className="h-10 border-subtle" value={state.deadline} onChange={(e) => set({ deadline: e.target.value })} {...invalid("deadline")} />
            </Field>
            {lite ? null : (
              <div className="flex min-w-0 flex-col gap-2">
                <Label id="goal-priority-label">Priority</Label>
                <div role="radiogroup" aria-labelledby="goal-priority-label" className="grid grid-cols-4 gap-1">
                  {PRIORITY_LABEL.map((p, i) => (
                    <label
                      key={p}
                      className={cn(
                        "flex h-10 min-w-0 cursor-pointer items-center justify-center rounded-md border text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60",
                        state.priority === i ? "border-accent bg-accent-band text-foreground" : "border-subtle bg-surface text-muted hover:text-foreground",
                      )}
                    >
                      <input type="radio" name="goal-priority" className="sr-only" checked={state.priority === i} onChange={() => set({ priority: i })} />
                      {p}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {lite ? null : (
            <Field group id="goal-boundaries" label="Hard boundaries" hint="For example: not before 07:00, or a work shift the planner must avoid." error={errors.boundaries}>
              <BoundariesEditor invalid={!!errors.boundaries} errorId="goal-boundaries-error" value={state.boundaries} onChange={(boundaries) => set({ boundaries })} />
            </Field>
          )}

          <Field id="goal-notes" label="Notes" error={errors.notes}>
            <TextArea id="goal-notes" value={state.notes} onChange={(e) => set({ notes: e.target.value })} {...invalid("notes")} />
          </Field>

          {lite ? null : (
            <label htmlFor="goal-active" className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-md font-medium">
              Active
              <Switch id="goal-active" checked={state.active} onCheckedChange={(active) => set({ active })} />
            </label>
          )}

          {formError ? (
            <p role="alert" className="text-md text-danger">
              {formError}
            </p>
          ) : null}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" className="h-10" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" className="h-10" disabled={busy}>
          {busy ? "Saving…" : goal ? "Save changes" : "Add goal"}
        </Button>
      </DialogFooter>
    </form>
  );
}
