"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { eventError } from "@/components/wizard/logic";
import { EventForm } from "@/components/wizard/event-form";
import { Field, SELECT_CLASS, type SavedEvent, type StepProps } from "@/components/wizard/fields";

export function ObligationsStep({ wizard, onSubmit, errorId, formId }: StepProps) {
  const { calendars } = wizard;
  const [events, setEvents] = useState<SavedEvent[]>(wizard.data.obligations.events);
  const [tpl, setTpl] = useState({ n: 0, title: "" });
  const [calId, setCalId] = useState(calendars[0]?.id ?? "");
  const cal = calendars.find((c) => c.id === calId);
  const recurring = cal?.series.filter((s) => s.kind === "series") ?? [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (events.some((x) => eventError(x))) return onSubmit({ ok: false, error: "Every obligation must end after it starts." });
    onSubmit({ ok: true, body: { events } });
  };

  return (
    <form id={formId} onSubmit={submit} aria-describedby={errorId} className="flex flex-col gap-4">
      <p className="text-md text-muted">Fixed commitments the planner works around: practice, work shifts, appointments.</p>
      {calendars.length > 0 && (
        <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-md font-medium">From a calendar</legend>
          <Field id="wz-ob-cal" label="Calendar">
            <select id="wz-ob-cal" className={SELECT_CLASS} value={calId} onChange={(e) => setCalId(e.target.value)}>
              {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {recurring.length === 0 ? <p className="text-sm text-muted">No recurring items this week.</p> : (
            <ul aria-label="Recurring items" className="flex flex-col gap-1">
              {recurring.map((s) => {
                const have = events.filter((e) => e.title === s.title).length;
                return (
                  <li key={s.key} className="flex items-center justify-between gap-2 text-md">
                    <span className="min-w-0 break-words">{s.title}{have > 0 && <span className="text-sm text-muted"> ({have} added)</span>}</span>
                    <Button variant="outline" size="sm" className="shrink-0 pointer-coarse:h-11" aria-label={`Use ${s.title} as a template`} onClick={() => setTpl({ n: tpl.n + 1, title: s.title })}>
                      Use
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      )}
      <EventForm key={tpl.n} initialTitle={tpl.title} id="wz-ob-new" legend="Create an obligation" events={events} onChange={setEvents} />
    </form>
  );
}
