"use client";

import type { ReactNode } from "react";

import type { Calendar, Result, SavedEvent, WeeklyEvent } from "@/components/wizard/logic";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export type { SavedEvent, WeeklyEvent };
export type SavedGoal = { id?: string; title: string; kind: string; durationMin: number | null; frequency: string | null };
type SavedBlock = { kind: string; label: string; days: number[]; startMin: number; endMin: number; maxBlockMin: number; sources: { type: string; linked_account_id?: string; calendar_id?: string }[] };
type Routine = { start: string; end: string; minMin: number };

/** Shape of GET /api/wizard. */
export type WizardData = {
  currentStep: number;
  status: "in_progress" | "completed";
  stepsDone: number[];
  data: {
    essentials: { rules: { kind: string; value: string; calendarId: string | null; essential: boolean }[]; events: SavedEvent[] };
    mealsSleep: { sleep: { start: string; end: string; minHours: number } | null; routines: Record<string, Routine> };
    tasks: { blocks: SavedBlock[] };
    obligations: { events: SavedEvent[] };
    goals: { goals: SavedGoal[]; freeFloorMin: number };
  };
  calendars: Calendar[];
  prefill: { sleep: { start: string; end: string; minHours: number }; routines: Record<string, Routine>; goals: SavedGoal[]; freeFloorMin: number };
};

/** Shape of the parts of GET /api/integrations/accounts the wizard uses. */
export type Account = { id: string; kind: string; label: string; calendars: { id: string; name: string; included: boolean }[] };

export type StepProps = {
  wizard: WizardData;
  accounts: Account[];
  /** Pass the built payload (or its validation error); the panel saves it. */
  onSubmit: (result: Result<unknown>) => void;
  /** Id of the element that shows this step's error, for aria-describedby. */
  errorId: string;
  /** Id for this step's <form>; the panel's submit button targets it. */
  formId: string;
};

export const FORM_ID = "wizard-step-form";
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const hm = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const toMin = (t: string): number => {
  const [h, m] = t.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

/** Input border with >=3:1 contrast on --surface; ui/input's default border-input is too faint for a control. */
export const FIELD_BORDER = "border-[#6b7490]";
/** Class for a text, number or time Input in the wizard. */
export const INPUT_CLASS = cn(FIELD_BORDER, "pointer-coarse:h-11");
export const HINT_CLASS = "text-sm text-[#8a90a3]";

export const SELECT_CLASS =
  `h-9 w-full min-w-0 rounded-md border ${FIELD_BORDER} bg-surface px-2 text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-md pointer-coarse:h-11`;

export function Field({ id, label, hint, className, children }: { id: string; label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p id={`${id}-hint`} className={HINT_CLASS}>{hint}</p>}
    </div>
  );
}

export function TextField({ id, label, value, onChange, hint, className, ...rest }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string } & Omit<React.ComponentProps<"input">, "id" | "value" | "onChange">) {
  return (
    <Field id={id} label={label} hint={hint}>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} {...rest} className={cn(FIELD_BORDER, "pointer-coarse:h-11", className)} />
    </Field>
  );
}

export function Check({ id, label, checked, onChange, hint }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label htmlFor={id} className="flex min-h-8 cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-md hover:bg-surface-2 pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent" />
      <span className="min-w-0">
        <span className="break-words">{label}</span>
        {hint && <span className={cn("block", HINT_CLASS)}>{hint}</span>}
      </span>
    </label>
  );
}

export function DayPicker({ idPrefix, legend, value, onChange, describedBy, invalid }: { idPrefix: string; legend: string; value: number[]; onChange: (v: number[]) => void; describedBy?: string; invalid?: boolean }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-md font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {DAY_ORDER.map((d) => (
          <label key={d} htmlFor={`${idPrefix}-${d}`} className="cursor-pointer">
            <input
              id={`${idPrefix}-${d}`}
              type="checkbox"
              className="peer sr-only"
              checked={value.includes(d)}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              onChange={(e) => onChange(e.target.checked ? [...value, d].sort() : value.filter((x) => x !== d))}
            />
            <span className={cn("inline-flex h-8 min-w-10 items-center justify-center rounded-md border px-2 text-sm text-muted peer-checked:border-transparent peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring pointer-coarse:h-11", FIELD_BORDER, invalid && "border-danger")}>
              {DAY_LABELS[d]}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Next occurrence (today or later, within 7 days) of each chosen weekday, as an ISO start/end in the browser's time zone. */
export function eventsForDays(title: string, days: number[], start: string, end: string, now = new Date()): { title: string; start: string; end: string }[] {
  return days.map((d) => {
    const at = (offset: number, time: string) => {
      const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
      return x;
    };
    let k = (d - now.getDay() + 7) % 7;
    if (k === 0 && at(0, start) < now) k = 7;
    return { title: title.trim(), start: at(k, start).toISOString(), end: at(k, end).toISOString() };
  });
}

/** One weekly event (repeats every week on `days`, 0=Sun..6=Sat). */
export const weeklyEvent = (title: string, days: number[], start: string, end: string): WeeklyEvent => ({
  title: title.trim(), days: [...days].sort((a, b) => a - b), startMin: toMin(start), endMin: toMin(end),
});

export const fmtEvent = (e: SavedEvent): string => {
  if ("days" in e) {
    const days = DAY_ORDER.filter((d) => e.days.includes(d)).map((d) => DAY_LABELS[d]).join(", ");
    return `${days} ${hm(e.startMin)}-${hm(e.endMin)}`;
  }
  const s = new Date(e.start), t = new Date(e.end);
  const day = s.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = (x: Date) => x.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day}, ${time(s)} to ${time(t)}`;
};
