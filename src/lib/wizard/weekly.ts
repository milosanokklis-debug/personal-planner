import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { loadSettings } from "@/lib/planner/context";
import { addDays, localDate, weekday, zonedToUtc } from "@/lib/planner/slots";

export type Series = { id: string; kind: "event" | "obligation"; title: string; days: number[]; startMin: number; endMin: number };
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Series live in user_settings.prefs.wizardSeries (no table), events rows are only the instances.
export const getSeries = (db: Db, userId: string, kind?: string): Series[] => {
  const r = db.prepare("SELECT prefs FROM user_settings WHERE user_id = ?").get(userId) as { prefs: string } | undefined;
  let l: Series[] = [];
  try {
    const raw = (JSON.parse(r?.prefs || "{}") as { wizardSeries?: unknown } | null)?.wizardSeries;
    const num = (v: unknown) => Number.isInteger(v);
    l = (Array.isArray(raw) ? raw : []).filter((s): s is Series => !!s && typeof s.id === "string" && (s.kind === "event" || s.kind === "obligation") && typeof s.title === "string"
      && Array.isArray(s.days) && s.days.every(num) && num(s.startMin) && num(s.endMin));
  } catch { /* corrupt prefs: no series */ }
  return kind ? l.filter((s) => s.kind === kind) : l;
};
export function setSeries(db: Db, userId: string, kind: string, mine: Series[]): void {
  const keep = getSeries(db, userId).filter((s) => s.kind !== kind);
  db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(?,?)").run(randomUUID(), userId);
  db.prepare("UPDATE user_settings SET prefs = json_set(CASE WHEN json_valid(prefs) AND json_type(prefs) = 'object' THEN prefs ELSE '{}' END, '$.wizardSeries', json(?)) WHERE user_id = ?").run(JSON.stringify([...keep, ...mine]), userId);
}

const MAX_WEEKS = 8;

/** Makes the Mon-Sun weeks' events rows for every stored weekly series (idempotent): the current week, plus up to MAX_WEEKS-1 later weeks that overlap [fromMs, toMs) when given. Wizard rows are never pushed or synced away. */
export function materializeWizardSeries(db: Db, userId: string, now: Date, range?: { fromMs: number; toMs: number }): void {
  const series = getSeries(db, userId);
  if (!series.length) return;
  const tz = loadSettings(db, userId).tz;
  const today = localDate(now.getTime(), tz);
  const thisMonday = addDays(today, -((weekday(today) + 6) % 7));
  const from = range ? localDate(range.fromMs, tz) : thisMonday, to = range ? localDate(range.toMs, tz) : thisMonday;
  const ins = db.prepare(`INSERT OR IGNORE INTO events(id,user_id,source,external_id,title,"start","end",kind,raw) VALUES(?,?,'wizard',?,?,?,?,?,?)`);
  for (let k = 0; k < MAX_WEEKS; k++) {
    const monday = addDays(thisMonday, 7 * k);
    if (k > 0 && (monday > to || addDays(monday, 6) < from)) continue;
    for (const s of series) {
      const { days } = s;
      const raw = JSON.stringify({ series: s.id, days, startMin: s.startMin, endMin: s.endMin });
      for (let i = 0; i < 7; i++) {
        const date = addDays(monday, i);
        if (!days.includes(weekday(date))) continue;
        const at = (m: number) => new Date(m >= 1440 ? zonedToUtc(addDays(date, 1), hm(m - 1440), tz) : zonedToUtc(date, hm(m), tz)).toISOString();
        const ext = `${s.id}:${date}`;
        ins.run(ext, userId, ext, s.title, at(s.startMin), at(s.endMin), s.kind, raw);
      }
    }
  }
}
