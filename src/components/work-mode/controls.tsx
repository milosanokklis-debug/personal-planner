"use client";

import * as React from "react";
import { Mic, MicOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Priority } from "@ops-hub/client";
import type { JobState } from "@/lib/ops/job-state";
import { PRIORITY_LEVELS } from "@/lib/ops/priority";
import type { ProjectStatus } from "@/lib/ops/work-mode-stats";
import { cn } from "@/lib/utils";
import { FIELD_BORDER, INPUT, LABEL, MONO, STATUS, StatusDot, appendPhrase, stateLabel } from "./bits";
import { useDictation } from "./use-dictation";

/** Work Mode controls on the shared ui/ primitives: one look and one set of states for every pane. */

const VARIANT = {
  primary: "bg-wm-text font-semibold text-wm-backdrop hover:bg-wm-muted active:bg-wm-subtle",
  secondary: "border border-wm-border-strong text-wm-text hover:bg-wm-card-2 active:bg-wm-border",
  ghost: "text-wm-muted hover:bg-wm-card hover:text-wm-text active:bg-wm-card-2",
  danger: "border border-wm-red/80 text-wm-red hover:bg-wm-red-dim active:bg-wm-red-dim",
} as const;
const SIZE = { default: "min-h-11 px-3 md:min-h-8", icon: "size-11 md:size-8" } as const;

type WmButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "size"> & {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  /** Pending: aria-busy and disabled, the label stays so the width holds. */
  busy?: boolean;
};

/** A Work Mode button (ui/Button underneath); 44px tall on phones, 32px from md up. */
export function WmButton({ variant = "secondary", size = "default", busy, disabled, className, ...props }: WmButtonProps) {
  return (
    <Button variant={null} size={null} disabled={disabled || busy} aria-busy={busy || undefined}
      className={cn("wm-hover gap-1.5 rounded-tile font-wm-sans text-md focus-visible:outline-wm-blue aria-busy:cursor-progress", SIZE[size], VARIANT[variant], className)}
      {...props} />
  );
}

const FIELD = cn(INPUT, "h-auto min-h-11 md:min-h-8 focus-visible:ring-0 focus-visible:outline-solid focus-visible:border-wm-field-border");
type Invalid = { invalid?: boolean };

/** A Work Mode text input (ui/Input underneath); `invalid` marks it for assistive tech and draws a red edge. */
export function WmInput({ invalid, className, ...props }: React.ComponentProps<"input"> & Invalid) {
  return <Input aria-invalid={invalid || undefined} className={cn(FIELD, className)} {...props} />;
}

export function WmTextarea({ invalid, className, ...props }: React.ComponentProps<"textarea"> & Invalid) {
  return <textarea aria-invalid={invalid || undefined} className={cn(FIELD, "resize-y", className)} {...props} />;
}

export function WmSelect({ invalid, className, ...props }: React.ComponentProps<"select"> & Invalid) {
  return <select aria-invalid={invalid || undefined} className={cn(FIELD, className)} {...props} />;
}

/** How urgent a new job is, by the owner's rule; the line under it says what the chosen level is for. */
export function PriorityField({ value, onChange }: { value: Priority; onChange: (v: Priority) => void }) {
  const id = React.useId();
  return (
    <div className="grid justify-items-start gap-1">
      <label htmlFor={id} className={LABEL}>Priority</label>
      <WmSelect id={id} name="priority" value={value} onChange={(e) => onChange(Number(e.target.value) as Priority)} aria-describedby={`${id}-rule`} className="w-auto">
        {PRIORITY_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.value} {l.name}</option>)}
      </WmSelect>
      <p id={`${id}-rule`} className="text-[13px] text-wm-muted">{PRIORITY_LEVELS[value].rule}</p>
    </div>
  );
}

/** Mic toggle for one text input; renders nothing where the browser has no Web Speech. `onSend` turns on the spoken send keyword and its hint. */
export function MicButton({ onText, field, onSend }: { onText: (t: string) => void; field: string; onSend?: () => void }) {
  const d = useDictation(onText, onSend);
  if (!d.supported) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <WmButton variant="ghost" size="icon" onClick={d.toggle} aria-pressed={d.listening} aria-label={`Dictate into ${field}`}
        title={d.listening ? "Stop dictation (Esc)" : "Dictate"}
        className={`border ${FIELD_BORDER} aria-pressed:border-wm-red aria-pressed:bg-wm-red-dim aria-pressed:text-wm-red`}>
        {d.listening ? <MicOff aria-hidden className="size-3.5" /> : <Mic aria-hidden className="size-3.5" />}
      </WmButton>
      <span className="max-w-48 truncate text-md text-wm-subtle italic" aria-live="polite">{d.interim}</span>
      {onSend && d.listening ? <span className="text-md text-wm-subtle">say &quot;send that&quot; to send</span> : null}
      {d.error ? <span role="alert" className="text-md text-wm-red">{d.error}</span> : null}
    </span>
  );
}

type FieldProps = {
  label: string;
  value: string;
  /** A state setter, so a dictated phrase appends to the latest value. */
  onChange: React.Dispatch<React.SetStateAction<string>>;
  hideLabel?: boolean;
  rows?: number;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  name?: string;
  /** Shown under the field as an alert, linked by aria-describedby; marks the field invalid. */
  error?: string | null;
};

/** A labelled text input or textarea with its mic button. */
export function DictationField({ label, value, onChange, hideLabel, rows = 3, multiline = true, placeholder, maxLength, required, name, error }: FieldProps) {
  const id = React.useId();
  const invalid = Boolean(error);
  const errorId = invalid ? `${id}-error` : undefined;
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : LABEL}>{label}</label>
      <div className="flex items-start gap-2">
        {multiline ? (
          <WmTextarea id={id} name={name} rows={rows} value={value} onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder} maxLength={maxLength} required={required} invalid={invalid} aria-describedby={errorId} />
        ) : (
          <WmInput id={id} name={name} type="text" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
            maxLength={maxLength} required={required} invalid={invalid} aria-describedby={errorId} />
        )}
        <MicButton field={label} onText={(t) => onChange((v) => appendPhrase(v, t))} />
      </div>
      {error ? <p id={errorId} role="alert" className="text-md text-wm-red">{error}</p> : null}
    </div>
  );
}

/** A job state or project status as a drawn mark plus its words; `label` replaces the words. */
export function StatusChip({ state, status, label, className }: { state?: JobState; status?: ProjectStatus; label?: string; className?: string }) {
  const text = label ?? (state ? stateLabel(state) : STATUS[status ?? "idle"].label);
  return (
    <span data-slot="status-chip" className={cn("inline-flex h-6 items-center gap-1.5 rounded-tile border border-wm-border px-1.5 text-xs leading-4 text-wm-text", MONO, className)}>
      <StatusDot state={state} status={status} decorative />
      <span>{text}</span>
    </span>
  );
}

/** A failed load: an alert with the reason and a retry; `onRetry` defaults to re-rendering the page on the server. */
export function HubFailure({ text, title = "Could not load this from the hub.", action = "Retry", onRetry }: {
  text: string; title?: string; action?: string; onRetry?: () => void;
}) {
  const router = useRouter();
  return (
    <div role="alert" className="grid max-w-3xl justify-items-start gap-2 rounded-tile border border-wm-red/80 bg-wm-red-dim p-4 text-wm-text">
      <p className="text-body font-semibold">{title}</p>
      <p className="text-md text-wm-muted">{text}</p>
      <WmButton onClick={onRetry ?? (() => router.refresh())}>{action}</WmButton>
    </div>
  );
}
