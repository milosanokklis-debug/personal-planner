"use client";

import * as React from "react";
import { Dialog } from "radix-ui";

import { Field, FIELD } from "@/components/calendar/calendar-actions";
import { isoToLocal, localToIso } from "@/components/calendar/edit-time";
import type { BlockEdit } from "@/components/calendar/use-block-edits";
import { Panel } from "@/components/calendar/event-detail";
import type { CalItem } from "@/components/calendar/layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Edit a planner block's title and Eastern start/end; saving goes through the optimistic hook. */
export function EditBlockDialog({ item, onSave, onClose, returnFocus }: { item: CalItem; onSave: (next: BlockEdit) => void; onClose: () => void; returnFocus?: React.RefObject<HTMLElement | null> }) {
  const uid = React.useId();
  const [error, setError] = React.useState<string | null>(null);
  // Opened from a menu item, Radix's own close-autofocus loses the race: refocus the trigger after it runs.
  React.useEffect(
    () => () => {
      setTimeout(() => setTimeout(() => returnFocus?.current?.focus()));
    },
    [returnFocus],
  );

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = String(f.get("title") ?? "").trim();
    const start = localToIso(String(f.get("start") ?? ""));
    const end = localToIso(String(f.get("end") ?? ""));
    if (!title) return setError("Enter a title.");
    if (!start || !end) return setError("Enter a start and end time.");
    if (Date.parse(end) <= Date.parse(start)) return setError("The end must be after the start.");
    onSave({ title, start, end });
    onClose();
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Panel title="Edit block" description="Times are Eastern.">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <Field id={`${uid}-title`} label="Title">
            <Input id={`${uid}-title`} name="title" required maxLength={120} autoComplete="off" autoFocus defaultValue={item.title} className={FIELD} aria-invalid={error ? true : undefined} aria-describedby={error ? `${uid}-error` : undefined} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id={`${uid}-start`} label="Start">
              <Input id={`${uid}-start`} name="start" type="datetime-local" step={900} required defaultValue={isoToLocal(Date.parse(item.start))} className={FIELD} />
            </Field>
            <Field id={`${uid}-end`} label="End">
              <Input id={`${uid}-end`} name="end" type="datetime-local" step={900} required defaultValue={isoToLocal(Date.parse(item.end))} className={FIELD} />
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
            <Button type="submit" className="pointer-coarse:h-11">
              Save changes
            </Button>
          </div>
        </form>
      </Panel>
    </Dialog.Root>
  );
}
