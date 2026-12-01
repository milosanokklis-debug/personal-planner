import type { Job as HubJob, JobState as HubJobState } from "@ops-hub/client";

/** Job states as the hub reads them: hub contract v3.24 (client 0.11.0) adds `cancelled`, which the vendored 0.9.0 does not list. */
export type JobState = HubJobState | "cancelled";
export type Job = Omit<HubJob, "state"> & { state: JobState };
