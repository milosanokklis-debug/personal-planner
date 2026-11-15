// Scenario builder: deterministic "now" points over a snapshot, each with a db stripped of planner output.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { migrate, openDb } from "@/lib/db";
import { addDays, localDate, weekday, zonedToUtc } from "@/lib/planner/slots";
import { scenariosDir, snapshotDir } from "./paths";

export type Scenario = { id: string; now: string; tz: string; kind: "weekly" | "midweek" | "deadline" | "holiday" | "stress"; set: "tuning" | "heldout"; /** Set by loadScenarios: the scenario folder. */ dir?: string };

const RULE = "heldout when the first byte of sha256(id) mod 3 == 0, else tuning";
const MAX_WEEKS = 8;
const DAY = 86_400_000;
const monday = (d: string) => addDays(d, -((weekday(d) + 6) % 7));
const set = (id: string): Scenario["set"] => (createHash("sha256").update(id).digest()[0] % 3 === 0 ? "heldout" : "tuning");

// Migrate a temp copy so older snapshots read and clear cleanly; the snapshot itself stays untouched.
function migratedCopy(snapshotDb?: string): { tmp: string; src: string } {
  const tmp = mkdtempSync(join(tmpdir(), "lab-scn-"));
  const src = join(tmp, "planner.db");
  copyFileSync(snapshotDb ?? join(snapshotDir(), "planner.db"), src);
  const mdb = openDb(src);
  try {
    migrate(mdb);
  } finally {
    mdb.close();
  }
  return { tmp, src };
}

/** Only points in [T-7d, T+28d], T = the snapshot's taken_at; no meta.json means no limit. */
function windowFn(snapshotDb?: string): (iso: string) => boolean {
  let taken = NaN;
  try { taken = Date.parse((JSON.parse(readFileSync(join(snapshotDb ? dirname(snapshotDb) : snapshotDir(), "meta.json"), "utf8")) as { taken_at: string }).taken_at); } catch { /* no meta.json: no range limit */ }
  return (iso) => Number.isNaN(taken) || (Date.parse(iso) >= taken - 7 * DAY && Date.parse(iso) <= taken + 28 * DAY);
}
export const inScenarioWindow = (snapshotDb: string, iso: string): boolean => windowFn(snapshotDb)(iso);

function writeScenarioDir(src: string, dir: string, s: Scenario): void {
  mkdirSync(dir, { recursive: true });
  copyFileSync(src, join(dir, "db.sqlite"));
  const db = new Database(join(dir, "db.sqlite"));
  try {
    db.pragma("journal_mode = DELETE");
    db.exec(`DELETE FROM planned_sessions WHERE source IN ('agent','deterministic'); DELETE FROM planner_state; DELETE FROM plan_notes; DELETE FROM questions WHERE status = 'open'; VACUUM`);
  } finally {
    db.close();
  }
  writeFileSync(join(dir, "scenario.json"), JSON.stringify(s, null, 2));
}

/** Builds one critic-suggested tuning scenario dir at `now` (stored as given); index.json is the caller's to update. */
export async function addStressScenario(o: { snapshotDb: string; outDir: string; now: string }): Promise<Scenario> {
  const { tmp, src } = migratedCopy(o.snapshotDb);
  try {
    const ro = new Database(src, { readonly: true, fileMustExist: true });
    let tz: string;
    try { tz = (ro.prepare("SELECT timezone FROM user_settings LIMIT 1").get() as { timezone: string } | undefined)?.timezone ?? "UTC"; } finally { ro.close(); }
    const id = `stress-${createHash("sha256").update(o.now).digest("hex").slice(0, 8)}`;
    const dir = join(o.outDir, id);
    const s: Scenario = { id, now: o.now, tz, kind: "stress", set: "tuning", dir };
    writeScenarioDir(src, dir, s);
    return s;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function buildScenarios(o: { snapshotDb?: string; outDir?: string } = {}): Promise<Scenario[]> {
  const out = o.outDir ?? scenariosDir();
  const { tmp, src } = migratedCopy(o.snapshotDb);
  const ro = new Database(src, { readonly: true, fileMustExist: true });
  let tz: string, rows: Record<string, string[]>;
  try {
    tz = (ro.prepare("SELECT timezone FROM user_settings LIMIT 1").get() as { timezone: string } | undefined)?.timezone ?? "UTC";
    const col = (sql: string) => (ro.prepare(sql).all() as { d: string | null }[]).flatMap((r) => (r.d ? [r.d] : []));
    rows = {
      activity: [...col(`SELECT "start" d FROM events`), ...col("SELECT due_at d FROM todos"), ...col("SELECT deadline d FROM goals")],
      deadlines: [...col("SELECT due_at d FROM todos"), ...col("SELECT deadline d FROM goals"), ...col(`SELECT "end" d FROM events WHERE source = 'canvas'`)],
      breaks: col(`SELECT "start" d FROM academic_periods WHERE kind IN ('break','holiday') ORDER BY "start"`),
    };
  } finally {
    ro.close();
  }
  const week = (iso: string) => monday(localDate(Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso), tz));
  const at = (mon: string, offset: number, hm: string) => new Date(zonedToUtc(addDays(mon, offset), hm, tz)).toISOString();
  // Only weeks whose points fall in [T-7d, T+28d]; T is the snapshot's taken_at.
  const inRange = windowFn(o.snapshotDb);
  const weeks = [...new Set(rows.activity.map(week))].sort().filter((m) => inRange(at(m, -1, "18:30")) || inRange(at(m, 2, "09:00"))).slice(-MAX_WEEKS);
  const list: Omit<Scenario, "set">[] = [];
  for (const m of weeks) {
    const [eve, mid] = [at(m, -1, "18:30"), at(m, 2, "09:00")];
    if (inRange(eve)) list.push({ id: `weekly-${m}`, now: eve, tz, kind: "weekly" });
    if (inRange(mid)) list.push({ id: `midweek-${m}`, now: mid, tz, kind: "midweek" });
  }
  const load = new Map<string, number>();
  for (const d of rows.deadlines.filter((d) => inRange(at(week(d), 0, "07:00")))) load.set(week(d), (load.get(week(d)) ?? 0) + 1);
  const heavy = [...load].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
  if (heavy) list.push({ id: `deadline-${heavy}`, now: at(heavy, 0, "07:00"), tz, kind: "deadline" });
  const brk = rows.breaks.find((d) => inRange(at(week(d), 1, "09:00")));
  if (brk) { const m = week(brk); list.push({ id: `holiday-${m}`, now: at(m, 1, "09:00"), tz, kind: "holiday" }); }

  const scenarios = list.map((s) => ({ ...s, set: set(s.id) }));
  rmSync(out, { recursive: true, force: true });
  for (const s of scenarios) {
    writeScenarioDir(src, join(out, s.id), s);
  }
  writeFileSync(join(out, "index.json"), JSON.stringify({ rule: RULE, scenarios }, null, 2));
  rmSync(tmp, { recursive: true, force: true });
  return scenarios;
}

export async function loadScenarios(dir: string = scenariosDir()): Promise<Scenario[]> {
  return (JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as { scenarios: Scenario[] }).scenarios.map((s) => ({ ...s, dir: join(dir, s.id) }));
}
