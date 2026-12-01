import type { Job as HubJob, JobState as HubJobState } from "@ops-hub/client";

/** Job states as the hub reads them: hub client 0.10 adds `cancelled`, which the vendored 0.9.0 does not list. */
export type JobState = HubJobState | "cancelled";
export type Job = Omit<HubJob, "state"> & { state: JobState };
