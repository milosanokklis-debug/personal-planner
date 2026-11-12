import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { createMemory, formatWhen, userTimezone } from "@/lib/memory";
import { randomUUID } from "node:crypto";

import { DAY_MS as DAY, parseRange } from "../_time";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const now = Date.now();
  const sessions = getDb()
    .prepare(
      `SELECT id, goal_id, title, "start", "end", status, locked, source FROM planned_sessions
       WHERE user_id = ? AND "start" >= ? AND "start" <= ? ORDER BY "start"`,
    )
    .all(user.id, new Date(now).toISOString(), new Date(now + 14 * DAY).toISOString());
  return json({ sessions });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const b = raw;
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (title.length < 1 || title.length > 120) return json({ error: "invalid-title" }, 400);
  const range = parseRange(b.start, b.end);
  if (!range) return json({ error: "invalid-times" }, 400);
  if (range.a < Date.now()) return json({ error: "past-times" }, 400);
  const { a, z } = range;
  const db = getDb();
  let goalId: string | null = null;
  if (b.goal_id !== undefined && b.goal_id !== null) {
    if (typeof b.goal_id !== "string") return json({ error: "invalid-goal" }, 400);
    const g = db.prepare("SELECT id FROM goals WHERE id = ? AND user_id = ?").get(b.goal_id, user.id);
    if (!g) return json({ error: "not-found" }, 404);
    goalId = b.goal_id;
  }
  const id = randomUUID();
  const tz = userTimezone(db, user.id);
  const when = formatWhen(new Date(a).toISOString(), tz);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,'planned',1,'user')`,
    ).run(id, user.id, goalId, title, new Date(a).toISOString(), new Date(z).toISOString());
    const m = createMemory(db, user.id, { kind: "decision", content: `Added ${title} on ${when} ${tz}` });
    if (!m.ok) throw new Error(m.error);
  })();
  return json({ id }, 201);
}
