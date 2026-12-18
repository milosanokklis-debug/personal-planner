import { cn } from "@/lib/utils";

export type TaskRowProps = {
  title?: string;
  done?: boolean;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  onToggle?: (done: boolean) => void;
  className?: string;
};

export function TaskRow({ title, done = false, loading, disabled, error, onToggle, className }: TaskRowProps) {
  const blocked = Boolean(disabled || loading);
  const state = error ? "error" : loading ? "loading" : disabled ? "disabled" : !title ? "empty" : done ? "done" : "default";
  if (!title && !loading && !error) {
    return (
      <p data-state="empty" className={cn("px-3 py-2 text-sm text-lf-subtle", className)}>
        Nothing to do
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={title || "Task"}
        data-state={state}
        aria-disabled={blocked || undefined}
        aria-busy={loading || undefined}
        aria-invalid={error ? true : undefined}
        onClick={blocked ? undefined : () => onToggle?.(!done)}
        className={cn(
          "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-md text-lf-text transition-colors hover:bg-lf-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lf-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-lf-danger",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-md border border-lf-border",
            done && "border-lf-accent bg-lf-accent text-lf-accent-fg",
          )}
        >
          {done ? "✓" : null}
        </span>
        {loading ? (
          <span className="h-4 w-32 animate-pulse rounded-md bg-lf-surface-2" data-testid="skeleton" />
        ) : (
          <span className={cn("truncate", done && "text-lf-muted line-through")}>{title}</span>
        )}
      </button>
      {error ? (
        <span role="alert" className="px-3 text-sm text-lf-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
