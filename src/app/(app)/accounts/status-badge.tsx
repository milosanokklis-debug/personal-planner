import { cn } from "@/lib/utils";

const MAP: Record<string, { label: string; cls: string }> = {
  active: { label: "Active", cls: "border-success/40 text-success" },
  reauth: { label: "Needs reconnect", cls: "border-accent/40 text-accent" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = MAP[status] ?? { label: "Error", cls: "border-danger/40 text-danger" };
  return (
    <span
      data-slot="status-badge"
      className={cn("inline-flex items-center rounded-pill border bg-surface-2 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)}
    >
      {s.label}
    </span>
  );
}
