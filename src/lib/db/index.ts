import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import type { EventInput } from "./types";

export type Db = Database.Database;
export type { EventInput, EventRow } from "./types";

export const MIGRATIONS_DIR = join(/*turbopackIgnore: true*/ process.cwd(), "src/lib/db/migrations");

export function openDb(path: string): Db {
  const db = new Database(path);
  if (path !== ":memory:" && path !== "") db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

let shared: Db | undefined;
export function getDb(): Db {
  if (!shared) {
    const path = process.env.DATABASE_PATH || "./data/planner.db";
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    shared = openDb(path);
  }
  return shared;
}

export function migrate(db: Db, dir: string = MIGRATIONS_DIR): void {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(
    (db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name),
  );
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql"))
    // auth-* migrations alter core tables, so they sort right after core-*: they must run after
    // the core tables exist, but before migrations from later parts that may depend on auth tables.
    .sort((a, b) => {
      // calendar-merge-* reworks the judgment tables, so it runs after every other part; wizard-* rebuilds events, so it runs last.
      const k = (f: string) => f.replace(/^auth-/, "core-~").replace(/^calendar-merge-/, "zz-calendar-merge-").replace(/^wizard-/, "zzz-wizard-");
      return k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : 0;
    });
  const hasRow = db.prepare("SELECT 1 FROM _migrations WHERE name = ?");
  const record = db.prepare("INSERT INTO _migrations(name, applied_at) VALUES(?, ?)");
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = readFileSync(join(dir, f), "utf8");
    db.transaction(() => {
      if (hasRow.get(f)) return;
      db.exec(sql);
      record.run(f, new Date().toISOString());
    }).immediate();
  }
}

export function upsertEvent(db: Db, event: EventInput): void {
  const now = new Date().toISOString();
  const defined = Object.fromEntries(Object.entries(event).filter(([, v]) => v !== undefined));
  const e = {
    calendar_id: null, title: null, all_day: 0, location: null, description: null, raw: null,
    created_at: now, updated_at: now, ...defined,
  };
  db.prepare(
    `INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",all_day,location,description,raw,created_at,updated_at)
     VALUES(@id,@user_id,@source,@external_id,@calendar_id,@title,@start,@end,@all_day,@location,@description,@raw,@created_at,@updated_at)
     ON CONFLICT(user_id,source,external_id) DO UPDATE SET
       calendar_id=excluded.calendar_id,title=excluded.title,"start"=excluded."start","end"=excluded."end",
       all_day=excluded.all_day,location=excluded.location,description=excluded.description,raw=excluded.raw,
       updated_at=excluded.updated_at`,
  ).run(e);
}
