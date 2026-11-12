import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { parseBoundaries } from "@/lib/planner/boundaries";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isHm = (v: unknown): v is string => typeof v === "string" && HHMM.test(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function loadPrefs(userId: string, strict = false): Record<string, unknown> | null {
  const r = getDb().prepare("SELECT prefs FROM user_settings WHERE user_id = ?").get(userId) as { prefs: string } | undefined;
  try {
    const p = r ? JSON.parse(r.prefs) : {};
    if (isObj(p)) return p;
    return strict && r ? null : {};
  } catch {
    return strict ? null : {};
  }
}

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ boundaries: parseBoundaries(loadPrefs(user.id) ?? {}) });
}

export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const b = await readBody(req);
  const bad = () => json({ error: "invalid-boundaries" }, 400);
  if (!isHm(b.sleepStart) || !isHm(b.sleepEnd)) return bad();
  if (typeof b.bufferMin !== "number" || !Number.isInteger(b.bufferMin) || b.bufferMin < 0 || b.bufferMin > 120) return bad();
  if (!Array.isArray(b.noWork)) return bad();
  const noWork: { days: number[]; start: string; end: string }[] = [];
  if (b.noWork.length > 20) return bad();
  for (const w of b.noWork as unknown[]) {
    if (!isObj(w) || !Array.isArray(w.days) || !w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) || new Set(w.days).size > 7) return bad();
    if (!isHm(w.start) || !isHm(w.end)) return bad();
    noWork.push({ days: w.days as number[], start: w.start, end: w.end });
  }
  const boundaries = { sleepStart: b.sleepStart, sleepEnd: b.sleepEnd, noWork, bufferMin: b.bufferMin };
  const prefs = loadPrefs(user.id, true);
  if (!prefs) return json({ error: "corrupt-prefs" }, 500);
  prefs.planner = { ...(isObj(prefs.planner) ? prefs.planner : {}), boundaries };
  getDb()
    .prepare(
      `INSERT INTO user_settings(id,user_id,prefs) VALUES(?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET prefs = excluded.prefs`,
    )
    .run(randomUUID(), user.id, JSON.stringify(prefs));
  return json({ boundaries: parseBoundaries(prefs) });
}
