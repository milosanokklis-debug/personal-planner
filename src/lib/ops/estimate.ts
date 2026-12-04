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

const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

/** "3:40 PM" split into the clock and the period. */
function clock(ms: number): [string, string] {
  const parts = ET.formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return [`${get("hour")}:${get("minute")}`, get("dayPeriod")];
}

type EtaJob = { state: string; estimate: Estimate | null; progress: { at: string; text: string }[] };

/** The listener writes "builder started on ..." when a Builder claims the job; the hub has no dedicated build-start field. */
const BUILD_START = /^builder started/i;

/** The owner's finish-time line for a job, in Eastern Time; null for a closed job. */
export function etaLabel(job: EtaJob, now: Date): string | null {
  if (["done", "dead", "cancelled"].includes(job.state)) return null;
  const e = job.estimate;
  if (!e) return "no estimate";
  const { min_minutes: lo, max_minutes: hi } = e;
  if (lo === undefined || hi === undefined) return `${e.bucket} · no time range`;
  if (job.state !== "building") return `Estimate from when a Builder picks it up: ~${lo}-${hi} min`;
  const first = job.progress.filter((p) => BUILD_START.test(p.text)).map((p) => Date.parse(p.at)).sort((a, b) => a - b)[0];
  const start = first ?? now.getTime();
  const [a, ap] = clock(start + lo * 60_000);
  const [b, bp] = clock(start + hi * 60_000);
  return `ETA ~${ap === bp ? `${a}-${b} ${bp}` : `${a} ${ap}-${b} ${bp}`} ET${first === undefined ? " (from now)" : ""}`;
}
