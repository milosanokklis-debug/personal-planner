import { createHash } from "node:crypto";
import type { Db } from "@/lib/db";
import { listContextMemories } from "@/lib/memory";
import { parseBoundaries, type Boundaries } from "./boundaries";
import type { Period } from "./slots";

const hasTable = (db: Db, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

export function loadSettings(db: Db, userId: string): Boundaries {
  const row = db.prepare("SELECT timezone, prefs FROM user_settings WHERE user_id = ?").get(userId) as
    | { timezone: string; prefs: string }
    | undefined;
  let prefs: Record<string, unknown> = {};
  try {
    const p = JSON.parse(row?.prefs ?? "{}") as unknown;
    if (typeof p === "object" && p !== null && !Array.isArray(p)) prefs = p as Record<string, unknown>;
  } catch {
    /* defaults */
  }
  return parseBoundaries({ ...prefs, timezone: row?.timezone });
}

export function loadPeriods(db: Db, userId: string): Period[] {
  if (!hasTable(db, "academic_periods")) return [];
  return db
    .prepare(`SELECT kind, "start", "end" FROM academic_periods WHERE user_id = ? ORDER BY "start"`)
    .all(userId) as Period[];
}

/** [table, columns, order]: everything the planner reads, so a change in any of it re-runs the planner. */
const WATCHED: [string, string, string][] = [
  ["events", "id, updated_at", "id"],
  ["email_items", "id, updated_at", "id"],
  ["goals", "id, updated_at", "id"],
  ["todos", "id, updated_at", "id"],
  ["planned_sessions", "id, updated_at", "id"],
  ["academic_periods", `id, "start", "end"`, "id"],
  ["user_profile", "data", "user_id"],
  ["priorities", "id, area, weight, rank", "id"],
  ["task_log", "id, kind, estimate_min, actual_min", "id"],
  ["wizard_progress", "steps_done, status", "user_id"],
  ["essential_rules", "id, calendar_id, match_kind, match_value, essential", "id"],
];
/** Triage answers and rules (kept is derived by the planner and left out on purpose). They change the plan only on some dates. */
const TRIAGE: [string, string, string][] = [
  ["event_triage", "event_id, class, answered, content_hash", "event_id"],
  ["triage_rules", "id, calendar_id, title_norm, sender, class", "id"],
  ["questions", "id, status, answer", "id"],
];

/** Hash (`withTriage` false leaves out triage answers, rules and questions) of ids + updated_at of everything the planner reads, plus the settings and memories it uses. */
export function changeHash(db: Db, userId: string, withTriage = true, windowEnd = 0): string {
  const h = createHash("sha256");
  h.update(`window:${windowEnd}`);
  for (const [t, cols, order] of withTriage ? [...WATCHED, ...TRIAGE] : WATCHED) {
    if (!hasTable(db, t)) continue;
    h.update(t);
    h.update(JSON.stringify(db.prepare(`SELECT ${cols} FROM ${t} WHERE user_id = ? ORDER BY ${order}`).all(userId)));
  }
  h.update("settings");
  h.update(JSON.stringify(loadSettings(db, userId)));
  h.update("memories");
  h.update(JSON.stringify(listContextMemories(db, userId).map((m) => ({ kind: m.kind, content: m.content }))));
  return h.digest("hex");
}

/** Hash of the data the planner never writes (synced events and mail, goals, periods, profile): a change during a run means the run missed it. */
export function sourceHash(db: Db, userId: string): string {
  const h = createHash("sha256");
  for (const [t, cols, order] of WATCHED.filter(([t]) => ["events", "email_items", "goals", "academic_periods", "user_profile", "priorities"].includes(t))) {
    if (!hasTable(db, t)) continue;
    h.update(JSON.stringify(db.prepare(`SELECT ${cols} FROM ${t} WHERE user_id = ? ORDER BY ${order}`).all(userId)));
  }
  h.update(JSON.stringify(loadSettings(db, userId)));
  return h.digest("hex");
}
