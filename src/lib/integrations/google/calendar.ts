import type { Db } from "@/lib/db";

export type CalendarSyncCounts = { calendars: number; inserted: number; updated: number; unchanged: number; removed: number };

export async function syncCalendars(
  _db: Db,
  _userId: string,
  _accountId: string,
  _opts: { now: Date },
): Promise<CalendarSyncCounts> {
  return { calendars: 0, inserted: 0, updated: 0, unchanged: 0, removed: 0 };
}
