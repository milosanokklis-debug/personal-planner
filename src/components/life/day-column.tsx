import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { EventChip } from "./event-chip";

export type DayEvent = { id: string; title?: string; time?: string };

export type DayColumnProps = {
  label: string;
  today?: boolean;
  events?: DayEvent[];
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  onRetry?: () => void;
  onSelectEvent?: (id: string) => void;
  className?: string;
};

export function DayColumn({ label, today, events = [], loading, disabled, error, onRetry, onSelectEvent, className }: DayColumnProps) {
  const state = error ? "error" : loading ? "loading" : disabled ? "disabled" : events.length ? "default" : "empty";
  return (
    <section
      aria-label={label}
      aria-busy={loading || undefined}
      aria-disabled={disabled || undefined}
      aria-invalid={error ? true : undefined}
      data-state={state}
      data-today={today || undefined}
      className={cn("flex min-w-0 flex-col gap-2 rounded-md border border-lf-border bg-lf-surface p-3 text-lf-text", today && "border-lf-accent", className)}
    >
      <h3 className={cn("text-md font-medium", today ? "text-lf-accent" : "text-lf-text")}>{label}</h3>
      {error ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-lf-danger">
          <span>{error}</span>
          {onRetry ? (
            <Button variant="outline" size="sm" className="border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : loading ? (
        [0, 1, 2].map((i) => <EventChip key={i} loading />)
      ) : events.length === 0 ? (
        <p className="text-sm text-lf-subtle">No events</p>
      ) : (
        events.map((e) => <EventChip key={e.id} title={e.title} time={e.time} disabled={disabled} onSelect={() => onSelectEvent?.(e.id)} />)
      )}
    </section>
  );
}
