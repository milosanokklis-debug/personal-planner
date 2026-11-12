import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type { Boundaries } from "./boundaries";
import { addDays, freeSlots, localDate, parseInstant, weekday, zonedToUtc, type Period } from "./slots";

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
    catchUp: !nextWeek,
    isMonday: weekday(today) === 1,
  };
}

const RESTRICTED = new Set(["homework", "class", "study"]);

type Src = { id: string; goal_id: string; title: string; start: string; end: string; kind: string };

/** Copies last week's recurring sessions 7 days ahead (wall-clock). Returns warnings for sessions that could not be placed. */
export function buildNextWeek(
  db: Db,
  userId: string,
  now: Date,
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
    .all(userId, new Date(w.sourceStart).toISOString(), new Date(w.targetStart).toISOString()) as Src[];

  const fromIso = new Date(w.targetStart).toISOString();
  const toIso = new Date(w.targetEnd).toISOString();
  const nextExisting = db
    .prepare(`SELECT goal_id, title, "start", "end" FROM planned_sessions WHERE user_id = ? AND status != 'skipped' AND "start" >= ? AND "start" < ?`)
    .all(userId, fromIso, toIso) as { goal_id: string | null; title: string; start: string; end: string }[];
  const fixed = nextExisting.map((x) => ({ start: x.start, end: x.end }));
  const warnings: string[] = [];
  const planned: { s: Src; start: number; end: number }[] = [];

  const shift = (s: Src) => {
    const a = Date.parse(s.start);
    const b = Date.parse(s.end);
    const start = zonedToUtc(addDays(localDate(a, tz), 7), localHm(a, tz), tz);
    return { start, end: start + (b - a) };
  };
  // A source is already copied when the target week holds as many same-goal sessions with its title as were consumed so far.
  const have = new Map<string, number>();
  for (const x of nextExisting) have.set(`${x.goal_id}|${x.title}`, (have.get(`${x.goal_id}|${x.title}`) ?? 0) + 1);
  const dup = (s: Src, start: number) => {
    if (nextExisting.some((x) => x.goal_id === s.goal_id && Date.parse(x.start) === start)) return true;
    const k = `${s.goal_id}|${s.title}`;
    const n = have.get(k) ?? 0;
    if (n > 0) {
      have.set(k, n - 1);
      return true;
    }
    return false;
  };
  const blocked = periods
    .filter((p) => p.kind === "break" || p.kind === "holiday")
    .map((p) => ({ s: parseInstant(p.start, tz), e: parseInstant(p.end, tz, true) }))
    .filter((p) => !Number.isNaN(p.s) && !Number.isNaN(p.e));
  const inBlocked = (start: number, end: number) => blocked.some((p) => start < p.e && end > p.s);
  // Never offer slots before now (catch-up): moved copies must land in the future.
  const slotFrom = new Date(Math.max(w.targetStart, now.getTime())).toISOString();
  const slots = () => freeSlots({ from: slotFrom, to: toIso, tz, events, fixedSessions: fixed, boundaries, periods });

  // Anchors (work/job) first, kept as-is; then the rest, moved to the first free slot on conflict.
  const ordered = [...srcs.filter((s) => isAnchorKind(s.kind)), ...srcs.filter((s) => !isAnchorKind(s.kind))];
  for (const s of ordered) {
    let { start, end } = shift(s);
    if (w.catchUp && start <= now.getTime()) continue;
    if (dup(s, start)) continue;
    if (RESTRICTED.has(s.kind) && inBlocked(start, end)) {
      warnings.push(`weekly: skipped "${s.title.slice(0, 60)}" (falls in a break or holiday)`);
      continue;
    }
    if (!isAnchorKind(s.kind)) {
      const fs = slots();
      const fits = fs.some((f) => Date.parse(f.start) <= start && Date.parse(f.end) >= end);
      if (!fits) {
        const dur = end - start;
        const restricted = RESTRICTED.has(s.kind);
        let pick: number | undefined;
        for (const f of fs) {
          const fe = Date.parse(f.end);
          const starts = [Math.max(Date.parse(f.start), now.getTime())];
          if (restricted) for (const p of blocked) starts.push(p.e);
          pick = starts.sort((x, y) => x - y).find(
            (c) => c >= Date.parse(f.start) && c > now.getTime() && c + dur <= fe && !(restricted && inBlocked(c, c + dur)),
          );
          if (pick !== undefined) break;
        }
        if (pick === undefined) {
          warnings.push(`weekly: no free time for "${s.title.slice(0, 60)}"`);
          continue;
        }
        start = pick;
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
    db.prepare(
      `INSERT INTO planner_state(id,user_id,snapshot,last_weekly_week) VALUES(?,?,'{}',?)
       ON CONFLICT(user_id) DO UPDATE SET last_weekly_week = excluded.last_weekly_week`,
    ).run(randomUUID(), userId, w.targetMonday);
    for (const p of planned) {
      ins.run(randomUUID(), userId, p.s.goal_id, p.s.title, new Date(p.start).toISOString(), new Date(p.end).toISOString());
    }
  })();
  return { warnings };
}
