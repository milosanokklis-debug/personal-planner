import type { Db } from "@/lib/db";
import { loadSettings } from "@/lib/planner/context";
import { addDays, localDate, weekday, zonedToUtc } from "@/lib/planner/slots";
import { recurId } from "@/lib/triage/actions";
import { normalizeTitle } from "@/lib/triage/store";
import type { Rule } from "./rules";

type Row = { calendar_id: string; title: string | null; raw: string | null; source: string; external_id: string };

/** The user's calendars, each with this week's events grouped into recurring series (or same-title events) and the pick already made (null = none). */
export function calendarSeries(db: Db, userId: string, now: Date) {
  const tz = loadSettings(db, userId).tz;
  const today = localDate(now.getTime(), tz);
  const monday = addDays(today, -((weekday(today) + 6) % 7));
  const from = new Date(zonedToUtc(monday, "00:00", tz)).toISOString();
  const to = new Date(zonedToUtc(addDays(monday, 7), "00:00", tz)).toISOString();
  const rows = db.prepare(
    `SELECT calendar_id, title, raw, source, external_id FROM events
     WHERE user_id = ? AND calendar_id IS NOT NULL AND source != 'wizard' AND kind != 'assignment' AND "start" >= ? AND "start" < ? ORDER BY "start", id`,
  ).all(userId, from, to) as Row[];
  const picks = db.prepare("SELECT calendar_id, match_kind, match_value, essential FROM essential_rules WHERE user_id = ? AND match_kind != 'event'").all(userId) as Rule[];
  return (db.prepare("SELECT id, name FROM calendars WHERE user_id = ? ORDER BY name, id").all(userId) as { id: string; name: string }[]).map((c) => {
    const groups = new Map<string, { key: string; kind: "series" | "title"; title: string; count: number; essential: boolean | null }>();
    for (const e of rows.filter((r) => r.calendar_id === c.id)) {
      const uid = e.source === "ics" ? e.external_id.replace(/:\d{4}-\d{2}-\d{2}T.*$/, "") : null; // ics external_id is `${uid}:${iso}`; uid is null (no series) when there is no iso suffix

      const series = recurId(e.raw) ?? (uid && uid !== e.external_id ? uid : null);
      const kind = series ? "series" : "title";
      const key = series ?? normalizeTitle(e.title ?? "");
      const g = groups.get(`${kind}:${key}`);
      if (g) { g.count++; continue; }
      const pick = picks.filter((p) => p.match_kind === kind && p.match_value === key && (!p.calendar_id || p.calendar_id === c.id)).sort((a, b) => Number(!!b.calendar_id) - Number(!!a.calendar_id))[0];
      groups.set(`${kind}:${key}`, { key, kind, title: e.title ?? "Event", count: 1, essential: pick ? pick.essential === 1 : null });
    }
    return { id: c.id, name: c.name, series: [...groups.values()] };
  });
}
