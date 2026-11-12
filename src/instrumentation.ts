export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getDb, migrate } = await import("@/lib/db");
  const { startScheduler } = await import("./lib/scheduler/schedule");
  migrate(getDb());
  if (process.env.DISABLE_SCHEDULER !== "1") startScheduler();
}
