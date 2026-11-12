"use client";

import * as React from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import type { BoundaryRow } from "./payload";

export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function Field({
  id,
  label,
  error,
  hint,
  children,
  className,
  group,
}: {
  group?: boolean;
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)} data-invalid={error ? "" : undefined}>
      {group ? (
        <>
          <Label id={`${id}-label`}>{label}</Label>
          <div role="group" aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-error` : undefined} className="flex flex-col gap-2">
            {children}
          </div>
        </>
      ) : (
        <>
          <Label htmlFor={id}>{label}</Label>
          {children}
        </>
      )}
      {hint && !error ? <p className="text-sm text-subtle">{hint}</p> : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextArea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-20 w-full rounded-md border border-subtle bg-surface px-3 py-2 text-base text-foreground transition-colors outline-none placeholder:text-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-danger aria-invalid:ring-danger/30 md:text-md",
        className,
      )}
      {...props}
    />
  );
}

export function DayPicker({
  value,
  onChange,
  label,
}: {
  value: number[];
  onChange: (v: number[]) => void;
  label?: string;
}) {
  return (
    <div {...(label ? { role: "group", "aria-label": label } : {})} className="grid grid-cols-7 gap-1">
      {DAY_SHORT.map((d, i) => {
        const on = value.includes(i);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            aria-label={DAY_LONG[i]}
            onClick={() => onChange(on ? value.filter((x) => x !== i) : [...value, i].sort((a, b) => a - b))}
            className={cn(
              "h-10 min-w-0 rounded-md border text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              on ? "border-accent bg-accent-band text-foreground" : "border-subtle bg-surface text-muted hover:text-foreground",
            )}
          >
            {d}
          </button>
        );
      })}
    </div>
  );
}

export function WindowsEditor({
  value,
  onChange,
  invalid,
  errorId,
}: {
  invalid?: boolean;
  errorId?: string;
  value: { from: string; to: string }[];
  onChange: (v: { from: string; to: string }[]) => void;
}) {
  const set = (i: number, patch: Partial<{ from: string; to: string }>) =>
    onChange(value.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  return (
    <div className="flex flex-col gap-2">
      {value.map((w, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
          <Input type="time" className="h-10 border-subtle" aria-label={`Window ${i + 1} start`} {...bad(invalid && !w.from, errorId)} value={w.from} onChange={(e) => set(i, { from: e.target.value })} />
          <Input type="time" className="h-10 border-subtle" aria-label={`Window ${i + 1} end`} {...bad(invalid && !w.to, errorId)} value={w.to} onChange={(e) => set(i, { to: e.target.value })} />
          <Button variant="ghost" size="icon" className="size-10" aria-label={`Remove window ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button variant="outline" className="h-10 self-start" onClick={() => onChange([...value, { from: "", to: "" }])}>
        <PlusIcon /> Add window
      </Button>
    </div>
  );
}

export function bad(on: boolean | undefined, errorId?: string) {
  return on ? { "aria-invalid": true as const, "aria-describedby": errorId } : {};
}

const BOUNDARY_LABEL: Record<BoundaryRow["type"], string> = {
  not_before: "Not before",
  not_after: "Not after",
  shift: "Shift (busy window)",
};

export function BoundariesEditor({
  value,
  onChange,
  invalid,
  errorId,
}: {
  value: BoundaryRow[];
  onChange: (v: BoundaryRow[]) => void;
  invalid?: boolean;
  errorId?: string;
}) {
  const set = (i: number, patch: Partial<BoundaryRow>) => onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  return (
    <div className="flex flex-col gap-3">
      {value.map((b, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-lg border border-border bg-canvas p-3" data-testid="boundary-row">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <Select value={b.type} onValueChange={(v) => set(i, { type: v as BoundaryRow["type"] })}>
              <SelectTrigger aria-label={`Boundary ${i + 1} type`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(BOUNDARY_LABEL) as BoundaryRow["type"][]).map((t) => (
                  <SelectItem key={t} value={t}>
                    {BOUNDARY_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="ghost" size="icon" className="size-10" aria-label={`Remove boundary ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <Trash2Icon />
            </Button>
          </div>
          {b.type === "shift" ? (
            <div className="grid grid-cols-2 gap-2">
              <Input type="time" className="h-10 border-subtle" aria-label={`Boundary ${i + 1} shift start`} {...bad(invalid && !b.from, errorId)} value={b.from} onChange={(e) => set(i, { from: e.target.value })} />
              <Input type="time" className="h-10 border-subtle" aria-label={`Boundary ${i + 1} shift end`} {...bad(invalid && !b.to, errorId)} value={b.to} onChange={(e) => set(i, { to: e.target.value })} />
            </div>
          ) : (
            <Input type="time" className="h-10 border-subtle" aria-label={`Boundary ${i + 1} time`} {...bad(invalid && !b.time, errorId)} value={b.time} onChange={(e) => set(i, { time: e.target.value })} />
          )}
          <div className="flex flex-col gap-2">
            <span className="text-sm text-subtle">{b.type === "shift" ? "Days (required)" : "Days (all days if none)"}</span>
            <DayPicker label={`Boundary ${i + 1} days`} value={b.days} onChange={(days) => set(i, { days })} />
          </div>
        </div>
      ))}
      <Button
        variant="outline"
        className="h-10 self-start"
        onClick={() => onChange([...value, { type: "not_before", time: "", from: "", to: "", days: [] }])}
      >
        <PlusIcon /> Add boundary
      </Button>
    </div>
  );
}
