"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DAYS, type ListField, type Question } from "@/lib/onboarding/questions";
import { cn } from "@/lib/utils";
import { EDGE } from "./edge";

type Props = {
  question: Question;
  value: unknown;
  onChange: (v: unknown) => void;
  invalid?: boolean;
  describedBy?: string;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-4 text-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    on ? "border-accent bg-accent text-primary-foreground" : cn(EDGE, "bg-transparent text-foreground hover:bg-surface-2"),
  );

export function QuestionInput({ question, value, onChange, invalid, describedBy }: Props) {
  const id = useId();
  const common = { id, "aria-invalid": invalid || undefined, "aria-describedby": describedBy, className: cn("h-11 focus-visible:ring-3 focus-visible:ring-ring", EDGE) };

  switch (question.kind) {
    case "time":
      return <Input {...common} type="time" aria-label={question.prompt} value={typeof value === "string" && value !== "dont_care" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
    case "minutes":
      return (
        <Input
          {...common}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          aria-label={question.prompt}
          value={typeof value === "number" && !Number.isNaN(value) ? String(value) : ""}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      );
    case "choice":
      return (
        <RadioChips
          label={question.prompt}
          options={(question.options ?? []).map((o) => ({ value: o.value as unknown, label: cap(o.label) }))}
          value={value}
          onChange={onChange}
          invalid={!!invalid}
          describedBy={describedBy}
          className="flex flex-wrap gap-2"
        />
      );
    case "multi-day": {
      const sel = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div role="group" aria-label={question.prompt} aria-describedby={describedBy} data-invalid={invalid || undefined} className="flex flex-wrap gap-2">
          {DAYS.map((d) => {
            const on = sel.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                className={chip(on)}
                onClick={() => onChange(on ? sel.filter((x) => x !== d) : DAYS.filter((x) => x === d || sel.includes(x)))}
              >
                {cap(d)}
              </button>
            );
          })}
        </div>
      );
    }
    case "confirm":
      return (
        <RadioChips
          label={question.prompt}
          options={[
            { value: true, label: "Yes" },
            { value: false, label: "No" },
          ]}
          value={value}
          onChange={onChange}
          invalid={!!invalid}
          describedBy={describedBy}
          className="flex gap-2"
          chipClassName="flex-1"
        />
      );
    case "list":
      return <ListEditor question={question} value={value} onChange={onChange} invalid={!!invalid} describedBy={describedBy} />;
    default:
      return <Input {...common} type="text" aria-label={question.prompt} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Radio group with roving tabindex: one tab stop, arrow keys move and select. */
function RadioChips({
  label,
  options,
  value,
  onChange,
  invalid,
  describedBy,
  className,
  chipClassName,
}: {
  label: string;
  options: { value: unknown; label: string }[];
  value: unknown;
  onChange: (v: unknown) => void;
  invalid: boolean;
  describedBy?: string;
  className?: string;
  chipClassName?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const checked = options.findIndex((o) => o.value === value);
  const tabStop = checked >= 0 ? checked : 0;

  function onKeyDown(e: React.KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + options.length) % options.length;
    refs.current[next]?.focus();
    onChange(options[next].value);
  }

  return (
    <div role="radiogroup" aria-label={label} aria-describedby={describedBy} aria-invalid={invalid || undefined} className={className}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === checked}
          tabIndex={i === tabStop ? 0 : -1}
          className={cn(chip(i === checked), chipClassName)}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Row = Record<string, unknown>;

function RowField({ field, row, first, onSet, inputRef, invalid, describedBy }: {
  field: ListField;
  row: Row;
  first: boolean;
  onSet: (key: string, v: unknown) => void;
  inputRef: (el: HTMLInputElement | null) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const id = useId();
  const v = row[field.key];
  const aria = first ? { "aria-invalid": invalid || undefined, "aria-describedby": describedBy } : {};
  const box = cn("h-11 min-w-0", EDGE);
  let control: React.ReactNode;
  if (field.type === "days") {
    const sel = Array.isArray(v) ? (v as string[]) : [];
    control = (
      <div role="group" aria-label={field.label} className="flex flex-wrap gap-1">
        {DAYS.map((d) => {
          const on = sel.includes(d);
          return (
            <button key={d} type="button" aria-pressed={on} className={chip(on)} onClick={() => onSet(field.key, DAYS.filter((x) => (x === d ? !on : sel.includes(x))))}>
              {cap(d)}
            </button>
          );
        })}
      </div>
    );
  } else if (field.type === "choice") {
    control = (
      <RadioChips
        label={field.label}
        options={(field.options ?? []).map((o) => ({ value: o.value as unknown, label: cap(o.label) }))}
        value={v}
        onChange={(x) => onSet(field.key, x)}
        invalid={first && !!invalid}
        describedBy={first ? describedBy : undefined}
        className="flex flex-wrap gap-2"
      />
    );
  } else if (field.type === "number") {
    control = (
      <Input id={id} {...aria} ref={first ? inputRef : undefined} className={box} type="number" inputMode="decimal" min={0} step="any" value={typeof v === "number" && !Number.isNaN(v) ? String(v) : ""} onChange={(e) => onSet(field.key, e.target.value === "" ? undefined : Number(e.target.value))} />
    );
  } else {
    control = (
      <Input id={id} {...aria} ref={first ? inputRef : undefined} className={box} type={field.type} value={typeof v === "string" ? v : ""} onChange={(e) => onSet(field.key, e.target.value)} />
    );
  }
  const labelled = field.type === "days" || field.type === "choice";
  return (
    <div className={cn("flex flex-col gap-1", field.type === "text" && "min-w-40 flex-1", labelled && "basis-full")}>
      {labelled ? <span className="text-sm text-muted-foreground">{field.label}</span> : <label htmlFor={id} className="text-sm text-muted-foreground">{field.label}</label>}
      {control}
    </div>
  );
}

function ListEditor({ question, value, onChange, invalid, describedBy }: Props) {
  const fields = question.fields;
  const rows = Array.isArray(value) ? (value as Row[]) : [];
  const nameKey = fields?.[0]?.key ?? "name";
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const addBtn = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<number | "add" | null>(null);

  // Runs after the row count changes: move focus to the new row, the previous row, or Add.
  useEffect(() => {
    const t = focusNext.current;
    focusNext.current = null;
    if (t === "add") addBtn.current?.focus();
    else if (t !== null) inputs.current[t]?.focus();
  }, [rows.length]);

  const setKey = (i: number, key: string, v: unknown) =>
    onChange(
      rows.map((x, j) => {
        if (j !== i) return x;
        const n: Row = { ...x, [key]: v };
        if (v === undefined) delete n[key];
        if (key === "estimateHours") {
          if (v === undefined) delete n.estimatedBy;
          else n.estimatedBy = "user";
        }
        return n;
      }),
    );

  return (
    <div className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <div key={i} role="group" aria-label={`${question.prompt} item ${i + 1}`} className="flex items-start gap-2">
          {fields ? (
            <div className="flex min-w-0 flex-1 flex-wrap gap-2">
              {fields
                .filter((f) => !f.showWhen || r[f.showWhen.key] === f.showWhen.value)
                .map((f, k) => (
                  <RowField key={f.key} field={f} row={r} first={k === 0} onSet={(key, v) => setKey(i, key, v)} inputRef={(el) => { inputs.current[i] = el; }} invalid={invalid} describedBy={describedBy} />
                ))}
            </div>
          ) : (
            <Input
              ref={(el) => {
                inputs.current[i] = el;
              }}
              className={cn("h-11", EDGE)}
              aria-label={`${question.prompt} item ${i + 1}`}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              value={typeof r.name === "string" ? r.name : ""}
              onChange={(e) => setKey(i, "name", e.target.value)}
            />
          )}
          <Button
            type="button"
            variant="outline"
            className={cn("size-11 shrink-0 px-0", fields && "mt-6", EDGE)}
            aria-label={`Remove item ${i + 1}`}
            onClick={() => {
              focusNext.current = i > 0 ? i - 1 : "add";
              onChange(rows.filter((_, j) => j !== i));
            }}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button
        ref={addBtn}
        type="button"
        variant="outline"
        className={cn("h-11 self-start", EDGE)}
        onClick={() => {
          focusNext.current = rows.length;
          onChange([...rows, { [nameKey]: "" }]);
        }}
      >
        <Plus /> Add
      </Button>
    </div>
  );
}
