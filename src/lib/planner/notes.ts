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

/** Known limit: plan_notes holds one note per ref, so an overflow note on an event: ref replaces any "Assumed fixed" note there and is deleted here; it returns on the next triage. Removes overflow notes ("Dropped:" / "Deadline at risk:") on event/todo/goal refs the current run did not re-write; other notes stay. */
export function clearStaleOverflowNotes(db: Db, userId: string, keepRefs: Set<string>): void {
  const del = db.prepare("DELETE FROM plan_notes WHERE user_id=? AND ref=?");
  for (const n of listNotes(db, userId)) {
    if (/^(event|todo|goal):/.test(n.ref) && /^(Dropped:|Kept:|Deadline at risk:)/.test(n.note) && !keepRefs.has(n.ref)) del.run(userId, n.ref);
  }
}
