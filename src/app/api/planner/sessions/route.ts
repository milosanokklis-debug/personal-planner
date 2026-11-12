import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { randomUUID } from "node:crypto";

const ISO_Z = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/;
const DAY = 86_400_000;

function parseIso(s: unknown): number | null {
  if (typeof s !== "string" || !ISO_Z.test(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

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
  const b = await readBody(req);
  const a = parseIso(b.start);
  const z = parseIso(b.end);
  const title = b.title;
  if (typeof title !== "string" || title.length < 1 || title.length > 120) return json({ error: "invalid-title" }, 400);
  if (a === null || z === null || z <= a || z - a > DAY) return json({ error: "invalid-times" }, 400);
  const db = getDb();
  let goalId: string | null = null;
  if (b.goal_id !== undefined && b.goal_id !== null) {
    if (typeof b.goal_id !== "string") return json({ error: "invalid-goal" }, 400);
    const g = db.prepare("SELECT id FROM goals WHERE id = ? AND user_id = ?").get(b.goal_id, user.id);
    if (!g) return json({ error: "not-found" }, 404);
    goalId = b.goal_id;
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,'planned',1,'user')`,
  ).run(id, user.id, goalId, title, new Date(a).toISOString(), new Date(z).toISOString());
  return json({ id }, 201);
}
