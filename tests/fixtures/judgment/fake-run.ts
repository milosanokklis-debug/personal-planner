import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { addUser, seedWizardDone } from "./week";

export const FAKE_BIN = resolve(__dirname, "../planner/fake-claude.mjs");
export const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
export const NO_REVIEW = { warnings: [], questions: [] };
export const A = "u-a";
export const USER = { id: A, email: "a@x.test" };

/** Points the planner's CLI at the fake with per-agent fixtures; returns a reader for the calls the fake saw. */
export function useFakeCli(extraction: unknown, review: unknown = NO_REVIEW) {
  const dir = mkdtempSync(join(tmpdir(), "fake-run-"));
  const ext = join(dir, "ext.json");
  const rev = join(dir, "rev.json");
  const calls = join(dir, "calls.jsonl");
  writeFileSync(ext, JSON.stringify(extraction));
  writeFileSync(rev, JSON.stringify(review));
  process.env.PLANNER_CLAUDE_BIN = FAKE_BIN;
  process.env.PLANNER_CLAUDE_CONFIG_DIR = join(dir, "cfg");
  process.env.FAKE_CLAUDE_FIXTURE_EXTRACTOR = ext;
  process.env.FAKE_CLAUDE_FIXTURE_REVIEWER = rev;
  process.env.FAKE_CLAUDE_CALLS_FILE = calls;
  return {
    calls: () =>
      (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : []).map(
        (l) => JSON.parse(l) as { agent: string; stdin: string },
      ),
  };
}

export function setupDb() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
export const runAt = (db: ReturnType<typeof openDb>, now: Date) => runPlanner(USER, { runId: randomUUID(), trigger: "manual" as const, now, db });
