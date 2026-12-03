import { estimateLabel, type Estimate } from "@/lib/ops/estimate";

/** The job's size bucket; `className` gives the surface's colours (ops board or Work Mode). */
export function EstimateBadge({ jobId, estimate, className }: { jobId: string; estimate: Estimate | null | undefined; className: string }) {
  if (!estimate) return null;
  const label = `Estimate ${estimateLabel(estimate)}`;
  return <span data-testid={`estimate-${jobId}`} role="img" title={label} aria-label={label} className={`rounded-tile px-1.5 font-mono text-xs leading-4 uppercase tracking-wide ${className}`}>{estimate.bucket}</span>;
}
