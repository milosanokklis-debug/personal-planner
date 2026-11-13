import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { addDays, localDate, parseInstant, weekday, zonedToUtc, type Period } from "./slots";

const ANCHOR_KINDS = new Set(["work", "job"]);
export const isAnchorKind = (kind: string | null | undefined) => ANCHOR_KINDS.has(kind ?? "");

const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

function localHm(utc: number, tz: string): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(utc));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("hour")}:${g("minute")}`;
}

export type WeekInfo = {
  targetMonday: string;
  sourceStart: number;
  targetStart: number;
  targetEnd: number;
  /** End of the planned span: the later of the target week's end and the end of today + 7 days (rolling). */
  planEnd: number;
  /** True when the target is the current week (Sunday 18:00 has not been reached). */
  catchUp: boolean;
  isMonday: boolean;
};

/** Target week: next week once Sunday 18:00 local is reached, else the current week. */
export function weekInfo(now: Date, tz: string): WeekInfo {
  const today = localDate(now.getTime(), tz);
  const currentMonday = mondayOf(today);
  const nextWeek = weekday(today) === 0 && localHm(now.getTime(), tz) >= "18:00";
  const targetMonday = nextWeek ? addDays(currentMonday, 7) : currentMonday;
  return {
    targetMonday,
    sourceStart: zonedToUtc(addDays(targetMonday, -7), "00:00", tz),
    targetStart: zonedToUtc(targetMonday, "00:00", tz),
    targetEnd: zonedToUtc(addDays(targetMonday, 7), "00:00", tz),
    planEnd: Math.max(zonedToUtc(addDays(targetMonday, 7), "00:00", tz), zonedToUtc(addDays(today, 8), "00:00", tz)),
    catchUp: !nextWeek,
    isMonday: weekday(today) === 1,
  };
}

const RESTRICTED = new Set(["homework", "class", "study"]);

type Src = {
  id: string; goal_id: string | null; title: string; start: string; end: string; locked: number; source: string;
  category: string | null; kind: string | null;
};

/**
 * Copies last week's fixed commitments and work blocks 7 days ahead (wall-clock), keeping `locked`, `source` and
 * category, before placement runs for the rest. Returns warnings, and the ids written so the run treats them as frozen.
 */
export function buildNextWeek(
  db: Db,
  userId: string,
  now: Date,
  w: WeekInfo,
  tz: string,
  periods: Period[],
): { warnings: string[]; ids: string[] } {
  const srcs = db
    .prepare(
      `SELECT s.id, s.goal_id, s.title, s."start", s."end", s.locked, s.source, s.category, g.kind FROM planned_sessions s
       LEFT JOIN goals g ON g.id = s.goal_id AND g.user_id = s.user_id
       WHERE s.user_id = ? AND s.status != 'skipped' AND s."start" >= ? AND s."start" < ?
         AND (s.category = 'fixed' OR g.kind IN ('work','job'))
       ORDER BY s."start", s.id`,
    )
    .all(userId, new Date(w.sourceStart).toISOString(), new Date(w.targetStart).toISOString()) as Src[];

  const nextExisting = db
    .prepare(`SELECT goal_id, title, "start" FROM planned_sessions WHERE user_id = ? AND status != 'skipped' AND "start" >= ? AND "start" < ?`)
    .all(userId, new Date(w.targetStart).toISOString(), new Date(w.targetEnd).toISOString()) as { goal_id: string | null; title: string; start: string }[];
  const warnings: string[] = [];
  const planned: { s: Src; start: number; end: number }[] = [];
  const blocked = periods
    .filter((p) => p.kind === "break" || p.kind === "holiday")
    .map((p) => ({ s: parseInstant(p.start, tz), e: parseInstant(p.end, tz, true) }))
    .filter((p) => !Number.isNaN(p.s) && !Number.isNaN(p.e));

  for (const s of srcs) {
    const a = Date.parse(s.start);
    const start = zonedToUtc(addDays(localDate(a, tz), 7), localHm(a, tz), tz);
    const end = start + (Date.parse(s.end) - a);
    if (w.catchUp && start <= now.getTime()) continue;
    // Already copied: the target week holds a same-title session at the shifted start.
    if (nextExisting.some((x) => x.title === s.title && x.goal_id === s.goal_id && Date.parse(x.start) === start)) continue;
    if (RESTRICTED.has(s.kind ?? "") && blocked.some((p) => start < p.e && end > p.s)) {
      warnings.push(`weekly: skipped "${s.title.slice(0, 60)}" (falls in a break or holiday)`);
      continue;
    }
    planned.push({ s, start, end });
  }

  const ids: string[] = [];
  const ins = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,?,'planned',?,?,?)`,
  );
  db.transaction(() => {
    db.prepare(
      `INSERT INTO planner_state(id,user_id,snapshot,last_weekly_week) VALUES(?,?,'{}',?)
       ON CONFLICT(user_id) DO UPDATE SET last_weekly_week = excluded.last_weekly_week`,
    ).run(randomUUID(), userId, w.targetMonday);
    for (const p of planned) {
      const id = randomUUID();
      ins.run(id, userId, p.s.goal_id, p.s.title, new Date(p.start).toISOString(), new Date(p.end).toISOString(), p.s.locked, p.s.source, p.s.category ?? "fixed");
      ids.push(id);
    }
  })();
  return { warnings, ids };
}
