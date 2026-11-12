import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type { Boundaries } from "./boundaries";
import { addDays, freeSlots, localDate, weekday, zonedToUtc, type Period } from "./slots";

const ANCHOR_KINDS = new Set(["work", "job"]);
export const isAnchorKind = (kind: string | null | undefined) => ANCHOR_KINDS.has(kind ?? "");

const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

function localHm(utc: number, tz: string): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(utc));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("hour")}:${g("minute")}`;
}

export type WeekInfo = {
  currentMonday: string;
  nextMonday: string;
  currentStart: number;
  nextStart: number;
  nextEnd: number;
  due: boolean; // Sunday 18:00 or later (local)
};

export function weekInfo(now: Date, tz: string): WeekInfo {
  const today = localDate(now.getTime(), tz);
  const currentMonday = mondayOf(today);
  const nextMonday = addDays(currentMonday, 7);
  return {
    currentMonday,
    nextMonday,
    currentStart: zonedToUtc(currentMonday, "00:00", tz),
    nextStart: zonedToUtc(nextMonday, "00:00", tz),
    nextEnd: zonedToUtc(addDays(nextMonday, 7), "00:00", tz),
    due: weekday(today) === 0 && localHm(now.getTime(), tz) >= "18:00",
  };
}

type Src = { id: string; goal_id: string; title: string; start: string; end: string; kind: string };

/** Copies last week's recurring sessions 7 days ahead (wall-clock). Returns warnings for sessions that could not be placed. */
export function buildNextWeek(
  db: Db,
  userId: string,
  w: WeekInfo,
  tz: string,
  boundaries: Boundaries,
  periods: Period[],
  events: { start: string; end: string; all_day?: number }[],
): { warnings: string[] } {
  const srcs = db
    .prepare(
      `SELECT s.id, s.goal_id, s.title, s."start", s."end", g.kind FROM planned_sessions s
       JOIN goals g ON g.id = s.goal_id AND g.user_id = s.user_id
       WHERE s.user_id = ? AND s.status != 'skipped' AND s."start" >= ? AND s."start" < ?
         AND g.frequency IS NOT NULL AND trim(g.frequency) != ''
       ORDER BY s."start", s.id`,
    )
    .all(userId, new Date(w.currentStart).toISOString(), new Date(w.nextStart).toISOString()) as Src[];

  const fromIso = new Date(w.nextStart).toISOString();
  const toIso = new Date(w.nextEnd).toISOString();
  const nextExisting = db
    .prepare(`SELECT goal_id, "start", "end" FROM planned_sessions WHERE user_id = ? AND status != 'skipped' AND "start" >= ? AND "start" < ?`)
    .all(userId, fromIso, toIso) as { goal_id: string | null; start: string; end: string }[];
  const fixed = nextExisting.map((x) => ({ start: x.start, end: x.end }));
  const warnings: string[] = [];
  const planned: { s: Src; start: number; end: number }[] = [];

  const shift = (s: Src) => {
    const a = Date.parse(s.start);
    const b = Date.parse(s.end);
    const start = zonedToUtc(addDays(localDate(a, tz), 7), localHm(a, tz), tz);
    return { start, end: start + (b - a) };
  };
  const dup = (s: Src, start: number) => nextExisting.some((x) => x.goal_id === s.goal_id && Date.parse(x.start) === start);
  const slots = () => freeSlots({ from: fromIso, to: toIso, tz, events, fixedSessions: fixed, boundaries, periods });

  // Anchors (work/job) first, kept as-is; then the rest, moved to the first free slot on conflict.
  const ordered = [...srcs.filter((s) => isAnchorKind(s.kind)), ...srcs.filter((s) => !isAnchorKind(s.kind))];
  for (const s of ordered) {
    let { start, end } = shift(s);
    if (dup(s, start)) continue;
    if (!isAnchorKind(s.kind)) {
      const fits = slots().some((f) => Date.parse(f.start) <= start && Date.parse(f.end) >= end);
      if (!fits) {
        const dur = end - start;
        const f = slots().find((x) => Date.parse(x.end) - Date.parse(x.start) >= dur);
        if (!f) {
          warnings.push(`weekly: no free time for "${s.title.slice(0, 60)}"`);
          continue;
        }
        start = Date.parse(f.start);
        end = start + dur;
      }
    }
    fixed.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    planned.push({ s, start, end });
  }

  const ins = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,'planned',0,'deterministic')`,
  );
  db.transaction(() => {
    for (const p of planned) {
      ins.run(randomUUID(), userId, p.s.goal_id, p.s.title, new Date(p.start).toISOString(), new Date(p.end).toISOString());
    }
  })();
  return { warnings };
}
