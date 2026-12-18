"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type DatePickerProps = {
  value?: string;
  month?: string;
  onChange?: (iso: string) => void;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  className?: string;
};

const DAY_MS = 86_400_000;
const parse = (iso: string) => new Date(`${iso}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => fmt(new Date(parse(iso).getTime() + n * DAY_MS));
function addMonths(iso: string, n: number) {
  const d = parse(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fmt(d);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const KEY_STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function DatePicker({ value, month, onChange, loading, disabled, error, className }: DatePickerProps) {
  const [cursor, setCursor] = useState(() => {
    const seed = value ?? (month ? `${month}-01` : "");
    return ISO.test(seed) && !Number.isNaN(parse(seed).getTime()) ? seed : fmt(new Date());
  });
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const blocked = Boolean(disabled || loading);
  const state = error ? "error" : loading ? "loading" : disabled ? "disabled" : value ? "default" : "empty";

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${cursor}"]`)?.focus();
  }, [cursor]);

  const first = new Date(Date.UTC(parse(cursor).getUTCFullYear(), parse(cursor).getUTCMonth(), 1));
  const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array<null>(first.getUTCDay()).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => addDays(fmt(first), i)),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const title = first.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const navClass = "border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus";

  function onKeyDown(e: React.KeyboardEvent) {
    const step = KEY_STEP[e.key];
    if (!step || blocked) return;
    e.preventDefault();
    moved.current = true;
    setCursor(addDays(cursor, step));
  }

  return (
    <div
      data-state={state}
      aria-busy={loading || undefined}
      aria-disabled={disabled || undefined}
      aria-invalid={error ? true : undefined}
      className={cn("flex w-fit flex-col gap-2 rounded-md border border-lf-border bg-lf-surface p-3 text-lf-text aria-invalid:border-lf-danger", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="sm" aria-label="Previous month" disabled={blocked} className={navClass} onClick={() => setCursor(addMonths(cursor, -1))}>
          ‹
        </Button>
        <span className="text-md font-medium">{title}</span>
        <Button variant="outline" size="sm" aria-label="Next month" disabled={blocked} className={navClass} onClick={() => setCursor(addMonths(cursor, 1))}>
          ›
        </Button>
      </div>
      {value ? null : <p className="text-sm text-lf-subtle">Pick a date</p>}
      <div ref={grid} role="grid" aria-label={title} onKeyDown={onKeyDown} className="flex flex-col gap-1">
        {weeks.map((week, w) => (
          <div role="row" key={w} className="grid grid-cols-7 gap-1">
            {week.map((iso, i) =>
              iso ? (
                <button
                  key={iso}
                  type="button"
                  role="gridcell"
                  data-date={iso}
                  aria-selected={iso === value}
                  disabled={blocked}
                  tabIndex={iso === cursor ? 0 : -1}
                  onClick={() => {
                    setCursor(iso);
                    onChange?.(iso);
                  }}
                  className={cn(
                    "size-9 rounded-md text-sm text-lf-text transition-colors hover:bg-lf-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lf-focus disabled:cursor-not-allowed disabled:opacity-50",
                    iso === value && "bg-lf-accent text-lf-accent-fg hover:bg-lf-accent",
                  )}
                >
                  {Number(iso.slice(8))}
                </button>
              ) : (
                <span key={i} role="gridcell" aria-hidden="true" />
              ),
            )}
          </div>
        ))}
      </div>
      {error ? (
        <span role="alert" className="text-sm text-lf-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
