import type { RunSync } from "@/lib/scheduler/contracts";

export const runSync: RunSync = async () => ({
  status: "skipped",
  summary: { reason: "sync part not built yet" },
});
