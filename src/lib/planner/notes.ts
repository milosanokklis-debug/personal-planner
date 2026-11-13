import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type PlanNote = { id: string; user_id: string; ref: string; note: string; created_at: string; updated_at: string };

/** One passive note per stable ref (`event:<id>`, `goal:<id>`, `todo:<id>`, `conflict:<key>`); never a planned_sessions id. */
export function upsertNote(db: Db, userId: string, ref: string, note: string): void {
  db.prepare(
    `INSERT INTO plan_notes(id,user_id,ref,note) VALUES(?,?,?,?)
     ON CONFLICT(user_id,ref) DO UPDATE SET note=excluded.note, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE note != excluded.note`,
  ).run(randomUUID(), userId, ref, note);
}

export function listNotes(db: Db, userId: string, refs?: string[]): PlanNote[] {
  const rows = db.prepare("SELECT * FROM plan_notes WHERE user_id=? ORDER BY ref").all(userId) as PlanNote[];
  return refs ? rows.filter((r) => refs.includes(r.ref)) : rows;
}
