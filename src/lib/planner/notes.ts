import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type NoteKind = "triage" | "overflow" | "conflict";
export type PlanNote = { id: string; user_id: string; ref: string; kind: NoteKind; note: string; created_at: string; updated_at: string };

/** One passive note per stable ref and kind (`event:<id>`, `goal:<id>`, `todo:<id>`); never a planned_sessions id. */
export function upsertNote(db: Db, userId: string, ref: string, note: string, kind: NoteKind = "triage"): void {
  db.prepare(
    `INSERT INTO plan_notes(id,user_id,ref,kind,note) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id,ref,kind) DO UPDATE SET note=excluded.note, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE note != excluded.note`,
  ).run(randomUUID(), userId, ref, kind, note);
}

export function listNotes(db: Db, userId: string, refs?: string[]): PlanNote[] {
  const rows = db.prepare("SELECT * FROM plan_notes WHERE user_id=? ORDER BY ref, kind").all(userId) as PlanNote[];
  return refs ? rows.filter((r) => refs.includes(r.ref)) : rows;
}

/** Removes notes of one kind on refs the current run did not re-write. Triage ("Assumed fixed") notes are never touched. */
export function clearStaleNotes(db: Db, userId: string, kind: "overflow" | "conflict", keepRefs: Set<string>): void {
  const del = db.prepare("DELETE FROM plan_notes WHERE user_id=? AND ref=? AND kind=?");
  for (const n of listNotes(db, userId)) if (n.kind === kind && !keepRefs.has(n.ref)) del.run(userId, n.ref, kind);
}
