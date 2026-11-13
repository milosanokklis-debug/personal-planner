"use client";

import { Plus, X } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DAYS, type Question } from "@/lib/onboarding/questions";
import { cn } from "@/lib/utils";

type Props = {
  question: Question;
  value: unknown;
  onChange: (v: unknown) => void;
  invalid: boolean;
  describedBy?: string;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-4 text-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    on ? "border-accent bg-accent text-primary-foreground" : "border-border-strong bg-transparent text-foreground hover:bg-surface-2",
  );

export function QuestionInput({ question, value, onChange, invalid, describedBy }: Props) {
  const id = useId();
  const common = { id, "aria-invalid": invalid || undefined, "aria-describedby": describedBy, className: "h-11" };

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
        <div role="radiogroup" aria-label={question.prompt} aria-describedby={describedBy} className="flex flex-wrap gap-2">
          {(question.options ?? []).map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={chip(value === o.value)} onClick={() => onChange(o.value)}>
              {cap(o.label)}
            </button>
          ))}
        </div>
      );
    case "multi-day": {
      const sel = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div role="group" aria-label={question.prompt} aria-describedby={describedBy} className="flex flex-wrap gap-2">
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
        <div role="radiogroup" aria-label={question.prompt} aria-describedby={describedBy} className="flex gap-2">
          {[
            { v: true, label: "Yes" },
            { v: false, label: "No" },
          ].map(({ v, label }) => (
            <button key={label} type="button" role="radio" aria-checked={value === v} className={cn(chip(value === v), "flex-1")} onClick={() => onChange(v)}>
              {label}
            </button>
          ))}
        </div>
      );
    case "list":
      return <ListEditor question={question} value={value} onChange={onChange} />;
    default:
      return <Input {...common} type="text" aria-label={question.prompt} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
  }
}

function ListEditor({ question, value, onChange }: Pick<Props, "question" | "value" | "onChange">) {
  const rows = Array.isArray(value) ? (value as { name?: string }[]) : [];
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            className="h-11"
            aria-label={`${question.prompt} item ${i + 1}`}
            value={r.name ?? ""}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
          />
          <Button type="button" variant="outline" className="size-11 px-0" aria-label={`Remove item ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" className="h-11 self-start" onClick={() => onChange([...rows, { name: "" }])}>
        <Plus /> Add
      </Button>
    </div>
  );
}
