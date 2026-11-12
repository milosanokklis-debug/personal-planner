import { join } from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

export const MIGRATIONS_DIR = join(process.cwd(), "src/lib/db/migrations");

export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  return db;
}

let shared: Db | undefined;
export function getDb(): Db {
  shared ??= openDb(process.env.DATABASE_PATH ?? "planner.db");
  return shared;
}

// STUB (RED phase): real implementation pending.
export function migrate(_db: Db, _dir: string = MIGRATIONS_DIR): void {}

// STUB (RED phase): real implementation pending.
export function upsertEvent(_db: Db, _event: Record<string, unknown>): void {}
