// Non-functional stub: exists so tests/core/calendar.test.ts fails on assertions, not imports.

import type { Db } from "@/lib/db";
import type { CalItem } from "@/components/calendar/layout";

export function loadCalendarItems(
  _db: Db,
  _userId: string,
  _fromISO: string,
  _toISO: string,
): CalItem[] {
  return [];
}
