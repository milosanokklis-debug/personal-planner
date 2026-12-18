import { cn } from "@/lib/utils";

export type EventChipProps = {
  title?: string;
  time?: string;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  onSelect?: () => void;
  className?: string;
};

export function EventChip({ title, time, loading, disabled, error, onSelect, className }: EventChipProps) {
  const blocked = Boolean(disabled || loading);
  const state = error ? "error" : loading ? "loading" : disabled ? "disabled" : title ? "default" : "empty";
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        data-state={state}
        aria-disabled={blocked || undefined}
        aria-busy={loading || undefined}
        aria-invalid={error ? true : undefined}
        onClick={blocked ? undefined : onSelect}
        className={cn(
          "flex w-full items-center gap-2 rounded-md border border-lf-border bg-lf-surface px-3 py-2 text-left text-sm text-lf-text transition-colors hover:bg-lf-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lf-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-lf-danger",
          className,
        )}
      >
        {loading ? (
          <span className="h-4 w-24 animate-pulse rounded-md bg-lf-surface-2" data-testid="skeleton" />
        ) : (
          <>
            {time ? <span className="shrink-0 text-lf-muted">{time}</span> : null}
            <span className={cn("truncate", !title && "text-lf-subtle")}>{title || "Untitled"}</span>
          </>
        )}
      </button>
      {error ? (
        <span role="alert" className="text-sm text-lf-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
