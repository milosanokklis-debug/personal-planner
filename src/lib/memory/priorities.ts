import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

type PriorityInput = { name: string; area: string; weight: number; rank: number; notes?: string };
type Priority = PriorityInput & { id: string; user_id: string };

function check(p: Partial<PriorityInput>): void {
  if (p.weight !== undefined && !(Number.isInteger(p.weight) && p.weight >= 1 && p.weight <= 5)) throw new Error("invalid weight");
  if (p.rank !== undefined && !Number.isInteger(p.rank)) throw new Error("invalid rank");
  if (p.notes !== undefined && typeof p.notes !== "string") throw new Error("invalid notes");
  for (const k of ["name", "area"] as const) {
    const v = p[k];
    if (v !== undefined && (typeof v !== "string" || !v.trim())) throw new Error(`invalid ${k}`);
  }
}
const get = (db: Db, userId: string, id: string) =>
  db.prepare("SELECT * FROM priorities WHERE id=? AND user_id=?").get(id, userId) as Priority | undefined;

export function addPriority(db: Db, userId: string, p: PriorityInput): Priority | undefined {
  check(p);
  if (p.name === undefined || p.area === undefined || p.weight === undefined || p.rank === undefined) throw new Error("missing field");
  const id = randomUUID();
  db.prepare("INSERT INTO priorities(id,user_id,name,area,weight,rank,notes) VALUES(?,?,?,?,?,?,?)")
    .run(id, userId, p.name, p.area, p.weight, p.rank, p.notes ?? null);
  return get(db, userId, id);
}
export function listPriorities(db: Db, userId: string): Priority[] {
  return db.prepare("SELECT * FROM priorities WHERE user_id=? ORDER BY rank, rowid").all(userId) as Priority[];
}
export function updatePriority(db: Db, userId: string, id: string, patch: Partial<PriorityInput>): Priority | undefined {
  check(patch);
  const cur = get(db, userId, id);
  if (!cur) return undefined;
  const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  db.prepare("UPDATE priorities SET name=?,area=?,weight=?,rank=?,notes=? WHERE id=? AND user_id=?")
    .run(n.name, n.area, n.weight, n.rank, n.notes ?? null, id, userId);
  return get(db, userId, id);
}
export function deletePriority(db: Db, userId: string, id: string): boolean {
  return db.prepare("DELETE FROM priorities WHERE id=? AND user_id=?").run(id, userId).changes > 0;
}
