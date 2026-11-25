import type { Db } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import { approvedEvents } from "./busy";
import { withHub } from "./hub";
import { OPS_SOURCE } from "./labels";

/**
 * Pushes the plan to the hub (contract v2.4, PUT /v1/schedule): the scheduler's blocks and the other timed calendar
 * items from a day ago to 8 days ahead. The hub replaces what starts in that window, so a block moved or deleted
 * since the last sync is replaced too. Block id is the Google event id (stable across moves, so the hub keeps its
 * checked_at). A failure is logged and returns false; it never fails the plan.
 */
const DAY = 86_400_000;
const MAX_ITEMS = 500;

export async function syncSchedule(db: Db, userId: string, now: Date): Promise<boolean> {
  const from = new Date(now.getTime() - DAY).toISOString();
  const to = new Date(now.getTime() + 8 * DAY).toISOString();
  const f = Date.parse(from);
  const t = Date.parse(to);
  const inWindow = (s: string, e: string) => Date.parse(s) >= f && Date.parse(s) < t && Date.parse(s) < Date.parse(e);
  const rows = db
    .prepare(`SELECT id, kind, ref_id, title, "start", "end", external_event_id FROM ops_blocks WHERE user_id=? AND "start" >= ? AND "start" < ? ORDER BY "start", id`)
    .all(userId, from, to) as { id: string; kind: string; ref_id: string; title: string; start: string; end: string; external_event_id: string | null }[];
  const blocks = rows
    .filter((r) => inWindow(r.start, r.end))
    .slice(0, MAX_ITEMS)
    .map((r) => ({
      id: r.external_event_id ?? r.id,
      start_at: r.start,
      end_at: r.end,
      title: r.title,
      task_ids: r.kind === "task" ? [r.ref_id] : [],
      job_id: r.kind === "job" ? r.ref_id : null,
    }));
  const events = loadCalendarItems(db, userId, from, to, "plan")
    .filter((it) => !it.allDay && it.source !== OPS_SOURCE && inWindow(it.start, it.end))
    .slice(0, MAX_ITEMS)
    .map((it) => ({ start_at: it.start, end_at: it.end, title: it.title }))
    .concat(approvedEvents(db, userId, from, to).map((e) => ({ start_at: e.start, end_at: e.end, title: e.title })))
    .slice(0, MAX_ITEMS);
  if (rows.length > MAX_ITEMS) console.error(`ops schedule sync: ${rows.length} blocks, only the first ${MAX_ITEMS} sent`);
  const r = await withHub((c) => c.putSchedule({ from, to, blocks, events }));
  if (!r.ok) console.error(`ops schedule sync: failed (${r.reason})`);
  return r.ok;
}
