import type { Db } from "@/lib/db";

/** Stub: the real helper (run one planner run when the user has no planned sessions) is built in calendar-merge step 8. */
export async function ensureFirstPlan(_db: Db, _userId: string, _run?: (userId: string) => Promise<unknown>): Promise<void> {}
