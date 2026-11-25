import type { Db } from "@/lib/db";
import type { SlottedItem } from "@/components/calendar/format";
import type { CalLayer } from "@/components/calendar/layer-toggle";
import { resolveClass } from "@/lib/triage/class-like";
import { ruleClass } from "@/lib/triage";
import { wizardRuleMap } from "@/lib/wizard/rules";
import { eventLink } from "@/lib/planner/links";
import { OPS_SOURCE } from "@/lib/ops/labels";
import { laneOfBlockKind } from "@/lib/ops/lane";

type Row = { id: string; title: string | null; start: string; end: string; all_day?: number; status?: string; category?: string | null };
type EventRow = Row & {
  kind: string | null; source: string; calendar_id: string | null; calendar_name: string | null;
  location: string | null; raw: string | null; external_id: string; cal_included: number | null;
  triage_class: string | null; answered: number | null; triage_reason: string | null; kept: number | null;
};

export function loadCalendarItems(db: Db, userId: string, fromISO: string, toISO: string, layer: CalLayer = "plan"): SlottedItem[] {
  const slots = new Map(
    (db.prepare("SELECT id FROM calendars WHERE user_id = ? ORDER BY id").all(userId) as { id: string }[]).map((c, i) => [c.id, i % 8]),
  );
  const events = db
    .prepare(
      `SELECT e.id, e.title, e."start", e."end", e.all_day, e.kind, e.source, e.external_id, e.calendar_id, e.location, e.raw, c.name AS calendar_name, c.included AS cal_included,
              t.class AS triage_class, t.answered AS answered, t.reason AS triage_reason, t.kept AS kept
       FROM events e LEFT JOIN calendars c ON c.id = e.calendar_id AND c.user_id = e.user_id
       LEFT JOIN event_triage t ON t.event_id = e.id AND t.user_id = e.user_id
       WHERE e.user_id = ? AND e."start" < ? AND e."end" > ? ORDER BY e."start", e.id`,
    )
    .all(userId, toISO, fromISO) as EventRow[];
  const sessions = db
    .prepare(`SELECT id, title, "start", "end", status, category, locked, source FROM planned_sessions WHERE user_id = ? AND "start" < ? AND "end" > ? AND status != 'skipped'`)
    .all(userId, toISO, fromISO) as (Row & { locked: number | null; source: string | null })[];
  const merged = new Map<string, SlottedItem[]>();
  const evItems: SlottedItem[] = [];
  const picks = wizardRuleMap(db, userId, events);
  const rules = ruleClass(db, userId, events);
  for (const r of events) {
    const eff = resolveClass({ ...r, cls: r.source === "wizard" ? "essential" : r.triage_class }, picks, rules); // user-made wizard events are fixed, as the planner treats them
    if (layer === "plan" && (eff === "hidden" || r.cal_included === 0)) continue;
    const triageClass = eff === "hidden" ? "noise" : eff ?? "ask";
    const kept = !!r.kept;
    // Only a stored triage row drops an event: an untriaged pick or rule keeps it on the calendar as non-essential.
    if (layer === "plan" && r.triage_class && (triageClass === "noise" || (triageClass === "optional" && !kept))) continue;
    const cal = r.calendar_id ? { id: r.calendar_id, name: r.calendar_name ?? r.calendar_id } : null;
    const key = cal && r.source.startsWith("google") ? JSON.stringify([r.title, r.start, r.end, !!r.all_day]) : null;
    const seen = key && cal ? merged.get(key)?.find((i) => !i.calendars!.some((c) => c.id === cal.id)) : undefined;
    if (seen) {
      seen.calendars!.push(cal!);
      if (seen.triageClass === "noise" && triageClass !== "noise") {
        seen.triageClass = triageClass; seen.triageReason = r.triage_reason; seen.kept = kept;
      }
      continue;
    }
    const it: SlottedItem = {
      id: r.id, kind: "event", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: !!r.all_day,
      eventKind: r.kind ?? "event", source: r.source, calendarId: r.calendar_id, calendars: cal ? [cal] : [],
      triageClass, triageReason: r.triage_reason, kept,
      url: eventLink(r.raw), location: r.location,
      colorSlot: r.calendar_id ? slots.get(r.calendar_id) : undefined,
    };
    if (key) merged.set(key, [...(merged.get(key) ?? []), it]);
    evItems.push(it);
  }
  // "Plan my week" blocks: local mirror of the scheduler's Planner-calendar events (the Planner calendar itself is not imported).
  const opsBlocks = db
    .prepare(`SELECT id, kind, title, "start", "end" FROM ops_blocks WHERE user_id = ? AND "start" < ? AND "end" > ? ORDER BY "start", id`)
    .all(userId, toISO, fromISO) as (Row & { kind: string })[];
  const out: SlottedItem[] = [
    ...evItems,
    ...opsBlocks.map((r): SlottedItem => ({
      id: `ops:${r.id}`, kind: "event", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: false,
      eventKind: "event", source: OPS_SOURCE, calendarId: null, calendars: [{ id: "ops-planner", name: "Planner" }],
      lane: laneOfBlockKind(r.kind),
    })),
    ...sessions.map((r): SlottedItem => ({
      id: r.id, kind: "session", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: false, status: r.status, category: r.category, locked: !!r.locked, source: r.source ?? undefined,
    })),
  ];
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
