import type { Db } from "@/lib/db";

/** Creates rule-based maintenance todos (D18), at most 3 per ISO week. Returns the ids created now. */
export function createMaintenanceTodos(_db: Db, _userId: string, _now: string): string[] {
  return [];
}
