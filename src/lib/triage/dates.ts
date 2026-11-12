import type { Db } from "@/lib/db";
import { loadSettings } from "@/lib/planner/context";
import { localDate } from "@/lib/planner/slots";

/** Local dates a question concerns (D11): an event's start day, or a task's session days plus due day. Empty = unknown (all days). */
export function questionDates(db: Db, userId: string, refType: string, refId: string): string[] {
  const tz = loadSettings(db, userId).tz;
  const out = new Set<string>();
  const add = (iso: string | null | undefined) => {
    const ms = iso ? Date.parse(iso) : NaN;
    if (!Number.isNaN(ms)) out.add(localDate(ms, tz));
  };
  if (refType === "event") {
    add((db.prepare('SELECT "start" s FROM events WHERE id=? AND user_id=?').get(refId, userId) as { s: string } | undefined)?.s);
  } else if (refType === "task" || refType === "todo") {
    add((db.prepare("SELECT due_at d FROM todos WHERE id=? AND user_id=?").get(refId, userId) as { d: string | null } | undefined)?.d);
    for (const r of db.prepare('SELECT "start" s FROM planned_sessions WHERE todo_id=? AND user_id=?').all(refId, userId) as { s: string }[]) add(r.s);
  }
  return [...out].sort();
}
