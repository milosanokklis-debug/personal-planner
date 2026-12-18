"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { JobState } from "@/lib/ops/job-state";
import type { ProjectStatus } from "@/lib/ops/work-mode-stats";
import { cn } from "@/lib/utils";
import { INPUT, MONO, STATUS, StatusDot, stateLabel } from "./bits";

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

const FIELD = cn(INPUT, "h-auto min-h-11 md:min-h-8 focus-visible:ring-0 aria-invalid:border-wm-red disabled:cursor-not-allowed disabled:opacity-50");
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

/** A job state or project status as a drawn mark plus its words; `label` replaces the words. */
export function StatusChip({ state, status, label, className }: { state?: JobState; status?: ProjectStatus; label?: string; className?: string }) {
  const text = label ?? (state ? stateLabel(state) : STATUS[status ?? "idle"].label);
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-tile border border-wm-border px-1.5 text-xs leading-4 text-wm-text", MONO, className)}>
      <StatusDot state={state} status={status} decorative />
      <span>{text}</span>
    </span>
  );
}
