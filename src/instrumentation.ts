export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getDb, migrate } = await import("@/lib/db");
  const { startScheduler } = await import("./lib/scheduler/schedule");
  migrate(getDb());
  if (process.env.DISABLE_SCHEDULER !== "1") {
    startScheduler();
    // web-full: replan requests, estimates actuals and the other hub loops, once a minute.
    const { startOpsTicker } = await import("./lib/ops/tick");
    startOpsTicker();
  }
}
