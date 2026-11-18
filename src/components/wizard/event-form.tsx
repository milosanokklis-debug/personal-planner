"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { DayPicker, Field, FIELD_BORDER, HINT_CLASS, TextField, eventsForDays, fmtEvent, type SavedEvent } from "@/components/wizard/fields";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Invalid = "title" | "days" | "times";

/** Add one-off events (title, days, start/end) to `events`; also lists and removes them. Held in the parent so the step can save them. */
/** `initialTitle` seeds the title field; remount (change `key`) to apply a new one. */
export function EventForm({ id, legend, events, onChange, initialTitle = "" }: { id: string; legend: string; events: SavedEvent[]; onChange: (e: SavedEvent[]) => void; initialTitle?: string }) {
  const [title, setTitle] = useState(initialTitle);
  const [days, setDays] = useState<number[]>([]);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [error, setError] = useState<{ msg: string; field: Invalid } | null>(null);
  const errId = `${id}-error`;

  const add = () => {
    // Show the message, mark the field(s) it concerns, and move focus to the first of them.
    const fail = (field: Invalid, msg: string, focusId: string) => {
      setError({ msg, field });
      document.getElementById(focusId)?.focus();
    };
    if (!title.trim()) return fail("title", "Give the event a title.", `${id}-title`);
    if (!days.length) return fail("days", "Pick at least one day.", `${id}-day-1`);
    if (!start || !end || end <= start) return fail("times", "The end time must be after the start time.", `${id}-start`);
    setError(null);
    onChange([...events, ...eventsForDays(title, days, start, end)]);
    setTitle("");
  };

  const invalid = (field: Invalid) => error?.field === field;
  const describe = (field: Invalid) => (invalid(field) ? errId : undefined);

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-md font-medium">{legend}</legend>
      {events.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label={`${legend}: added`}>
          {events.map((e, i) => (
            <li key={`${e.start}-${i}`} className="flex items-center justify-between gap-2 rounded-md bg-surface-2 px-2 py-1 text-md">
              <span className="min-w-0"><span className="font-medium">{e.title}</span> <span className="text-sm text-muted">{fmtEvent(e)}</span></span>
              <Button variant="ghost" size="icon" className="size-8 shrink-0 pointer-coarse:size-11" aria-label={`Remove ${e.title}, ${fmtEvent(e)}`} onClick={() => onChange(events.filter((_, j) => j !== i))}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <TextField id={`${id}-title`} label="Title" value={title} onChange={setTitle} autoComplete="off" aria-invalid={invalid("title") || undefined} aria-describedby={describe("title")} />
      <DayPicker idPrefix={`${id}-day`} legend="Days" value={days} onChange={setDays} invalid={invalid("days")} describedBy={describe("days")} />
      <div className="grid grid-cols-2 gap-2">
        <Field id={`${id}-start`} label="Start"><Input id={`${id}-start`} type="time" value={start} onChange={(e) => setStart(e.target.value)} className={cn(FIELD_BORDER, "pointer-coarse:h-11")} aria-invalid={invalid("times") || undefined} aria-describedby={describe("times")} /></Field>
        <Field id={`${id}-end`} label="End"><Input id={`${id}-end`} type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={cn(FIELD_BORDER, "pointer-coarse:h-11")} aria-invalid={invalid("times") || undefined} aria-describedby={describe("times")} /></Field>
      </div>
      <p className={HINT_CLASS}>Adds one event on the next chosen day(s).</p>
      {error && <p id={errId} role="alert" className="text-sm text-danger">{error.msg}</p>}
      <Button variant="outline" size="sm" className="self-start pointer-coarse:h-11" onClick={add}>
        <Plus aria-hidden="true" /> Add event
      </Button>
    </fieldset>
  );
}
