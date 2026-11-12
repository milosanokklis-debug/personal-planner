import type { RunPlanner } from "@/lib/scheduler/contracts";

export const runPlanner: RunPlanner = async () => ({
  status: "skipped",
  summary: { reason: "planner part not built yet" },
});
