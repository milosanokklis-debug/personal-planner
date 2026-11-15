// One scenario, one process: fixed clock, dry-run planner, result JSON. Args: --scenario <json> --manifest <json> --out <file>.
// DATABASE_PATH is a private copy of the scenario db (the planner writes its own rows to it).
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: a } = parseArgs({ options: { scenario: { type: "string" }, manifest: { type: "string" }, out: { type: "string" } } });
const sc = JSON.parse(readFileSync(a.scenario!, "utf8")) as { id: string; now: string };
const m = JSON.parse(readFileSync(a.manifest!, "utf8")) as { stages: Record<string, { enabled: boolean; model: "haiku" | "sonnet" | "opus" }>; placement: Record<string, number>; limits?: { events?: number; emails?: number } };

// Clock shim first: new Date() starts at the scenario's now and advances with real elapsed time.
const Real = Date;
const base = Real.parse(sc.now);
const t0 = Real.now();
const nowMs = () => base + (Real.now() - t0);
class FixedDate extends Real {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(nowMs());
    else super(...(args as [number]));
  }
  static now = nowMs;
}
globalThis.Date = FixedDate as unknown as DateConstructor;

async function main() {
  const started = Real.now();
  const { openDb } = await import("@/lib/db");
  const { runPlanner } = await import("@/lib/planner");
  const { weekInfo } = await import("@/lib/planner/weekly");
  const { addDays } = await import("@/lib/planner/slots");

  const db = openDb(process.env.DATABASE_PATH!);
  const usage: Record<string, { cost_usd: number; input_tokens: number; output_tokens: number }> = {};
  for (const k of ["extractor", "reviewer", "conflict"]) usage[k] = { cost_usd: 0, input_tokens: 0, output_tokens: 0 };
  let result: Record<string, unknown>;
  try {
    const user = db.prepare("SELECT id, email FROM users LIMIT 1").get() as { id: string; email: string };
    const tz = (db.prepare("SELECT timezone FROM user_settings WHERE user_id = ?").get(user.id) as { timezone: string }).timezone;
    const now = new Date(sc.now);
    // Make the scenario plan: pretend last week's weekly build already ran (weeklyDue needs lastWeek < targetMonday).
    const prev = addDays(weekInfo(now, tz).targetMonday, -7);
    db.prepare("INSERT INTO planner_state (id, user_id, snapshot, last_weekly_week) VALUES (?,?,?,?)").run("lab-state", user.id, "{}", prev);
    const r = await runPlanner(user, { runId: `lab-${sc.id}`, trigger: "manual", now, db }, {
      dryRun: true, stages: m.stages, placement: m.placement, limits: m.limits,
      onUsage: (stage, u) => { const t = usage[stage]; t.cost_usd += u.cost_usd; t.input_tokens += u.input_tokens; t.output_tokens += u.output_tokens; },
    });
    const sum = (r.summary ?? {}) as { warnings?: string[]; error?: string };
    const planned = ((r as { planned?: { title: string; start: string; end: string; category: string }[] }).planned ?? []).map(({ title, start, end, category }) => ({ title, start, end, category }));
    const questions = db.prepare("SELECT kind, ref_type, ref_id, prompt FROM questions WHERE user_id = ? AND status = 'open'").all(user.id);
    // shortcut: runPlanner does not expose its validate() output; a blocked plan surfaces as status error with the text in warnings.
    result = { scenario: sc.id, status: r.status, calendar: planned, validation: [], questions, warnings: sum.error ? [sum.error] : (sum.warnings ?? []), wall_ms: Real.now() - started, usage };
  } finally {
    db.close();
  }
  writeFileSync(a.out!, JSON.stringify(result, null, 2));
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
