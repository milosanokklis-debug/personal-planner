import type { Job } from "./job-state";

/** Hub v3.32: the Qualifier's size of a job against past done jobs. Typed here: the vendored client (0.14.0) predates it. */
export type Estimate = { bucket: "S" | "M" | "L" | "XL"; reason: string; basis_job_ids: string[]; low_confidence: boolean; min_minutes?: number; max_minutes?: number };

export function estimateOf(job: Job): Estimate | null {
  return (job as Job & { estimate?: Estimate | null }).estimate ?? null;
}

/** "M · based on 4 jobs · low confidence" */
export function estimateLabel(e: Estimate): string {
  const n = e.basis_job_ids.length;
  return [e.bucket, n ? `based on ${n} job${n === 1 ? "" : "s"}` : null, e.low_confidence ? "low confidence" : null].filter(Boolean).join(" · ");
}
