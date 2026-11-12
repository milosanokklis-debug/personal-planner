import { runForUser } from "@/lib/scheduler/run";

type RunUser = Parameters<typeof runForUser>[0];

/** Start a plan run after a successful sync/add, without blocking the response; failures are swallowed. */
export function startPlanRun(user: RunUser): void {
  void Promise.resolve()
    .then(() => runForUser(user, "manual"))
    .catch(() => undefined);
}
