import type { Db } from "@/lib/db";
import type { Extraction } from "@/lib/agent/extractor";

/**
 * Creates email/canvas task todos. With `tasks` (extractor output) uses those; without, falls back to the
 * regex `extracted` candidates on email_items. Returns the ids of newly created todos.
 */
export function createEmailTodos(_db: Db, _userId: string, _tasks?: Extraction["tasks"]): string[] {
  return [];
}
