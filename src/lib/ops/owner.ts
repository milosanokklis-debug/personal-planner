import type { Db } from "@/lib/db";

/**
 * The planner user the hub's loops act for (the hub has one owner). LOCAL_USER_EMAIL's account when it is set and
 * exists, else the only user; with several users and no LOCAL_USER_EMAIL there is no owner and the loops skip.
 */
export function opsOwnerId(db: Db): string | null {
  const email = process.env.LOCAL_USER_EMAIL?.trim().toLowerCase();
  if (email) {
    const u = db.prepare("SELECT id FROM users WHERE lower(email)=?").get(email) as { id: string } | undefined;
    if (u) return u.id;
  }
  const all = db.prepare("SELECT id FROM users LIMIT 2").all() as { id: string }[];
  return all.length === 1 ? all[0].id : null;
}

export function getState(db: Db, userId: string, key: string): string | null {
  return (db.prepare("SELECT value FROM ops_state WHERE user_id=? AND key=?").get(userId, key) as { value: string } | undefined)?.value ?? null;
}

export function setState(db: Db, userId: string, key: string, value: string): void {
  db.prepare("INSERT INTO ops_state(user_id,key,value,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .run(userId, key, value, new Date().toISOString());
}

export function clearState(db: Db, userId: string, key: string): void {
  db.prepare("DELETE FROM ops_state WHERE user_id=? AND key=?").run(userId, key);
}
