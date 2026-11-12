import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { TAB_KINDS, type Constraint, type GoalInput, type PreferredTimes } from "./schema";

type Db = Database.Database;

type GoalRow = {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  notes: string | null;
  duration_min: number | null;
  frequency: string | null;
  preferred_times: string | null;
  constraints: string | null;
  deadline: string | null;
  priority: number;
  active: number;
  created_at: string;
  updated_at: string;
};

type Goal = Omit<GoalRow, "preferred_times" | "constraints"> & {
  preferred_times: PreferredTimes | null;
  constraints: Constraint[] | null;
};

function decode<T>(s: string | null | undefined): T | null {
  if (s == null) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

export function parseGoalRow(row: GoalRow): Goal {
  return {
    ...row,
    preferred_times: decode<PreferredTimes>(row.preferred_times),
    constraints: decode<Constraint[]>(row.constraints),
  };
}

export function listGoals(db: Db, userId: string, opts: { tab?: string } = {}): Goal[] {
  const kinds = opts.tab && Object.hasOwn(TAB_KINDS, opts.tab) ? TAB_KINDS[opts.tab] : undefined;
  if (opts.tab && !kinds) return [];
  const rows = kinds
    ? (db
        .prepare(
          `SELECT * FROM goals WHERE user_id = ? AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY created_at, id`,
        )
        .all(userId, ...kinds) as GoalRow[])
    : (db.prepare("SELECT * FROM goals WHERE user_id = ? ORDER BY created_at, id").all(userId) as GoalRow[]);
  return rows.map(parseGoalRow);
}

export function getGoal(db: Db, userId: string, id: string): Goal | null {
  const r = db.prepare("SELECT * FROM goals WHERE id = ? AND user_id = ?").get(id, userId) as GoalRow | undefined;
  return r ? parseGoalRow(r) : null;
}

const json = (v: unknown) => (v == null ? null : JSON.stringify(v));

export function createGoal(db: Db, userId: string, input: Partial<GoalInput>): Goal {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO goals(id,user_id,kind,title,notes,duration_min,frequency,preferred_times,constraints,deadline,priority,active)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    userId,
    input.kind,
    input.title,
    input.notes ?? null,
    input.duration_min ?? null,
    input.frequency ?? null,
    json(input.preferred_times),
    json(input.constraints),
    input.deadline ?? null,
    input.priority ?? 0,
    input.active ?? 1,
  );
  return getGoal(db, userId, id)!;
}

const COLS = ["kind", "title", "notes", "duration_min", "frequency", "deadline", "priority", "active"] as const;

export function updateGoal(db: Db, userId: string, id: string, patch: Partial<GoalInput>): Goal | null {
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const c of COLS) {
    if (patch[c] !== undefined) {
      sets.push(`${c} = ?`);
      vals.push(patch[c]);
    }
  }
  for (const c of ["preferred_times", "constraints"] as const) {
    if (patch[c] !== undefined) {
      sets.push(`${c} = ?`);
      vals.push(json(patch[c]));
    }
  }
  sets.push("updated_at = ?");
  vals.push(new Date().toISOString());
  const res = db.prepare(`UPDATE goals SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`).run(...vals, id, userId);
  return res.changes ? getGoal(db, userId, id) : null;
}

export function deleteGoal(db: Db, userId: string, id: string): boolean {
  return db.prepare("DELETE FROM goals WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
}
