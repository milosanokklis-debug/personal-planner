import type { Flag, FlagKind, Job } from "@ops-hub/client";

export const BOARD_FILTERS: { key: FlagKind; label: string }[] = [
  { key: "helpmee", label: "HELPMEE" },
  { key: "question", label: "Question" },
  { key: "stalled", label: "Stalled" },
  { key: "devops", label: "Devops" },
];

/** Flags that are still set (the hub keeps cleared ones with cleared_at). */
export const activeFlags = (job: Pick<Job, "flags">): Flag[] => (job.flags ?? []).filter((f) => f.cleared_at === null);
