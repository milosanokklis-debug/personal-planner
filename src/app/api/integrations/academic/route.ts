import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { addAcademicSource, addManualPeriod } from "@/lib/integrations/academic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ["term", "break", "holiday", "finals"] as const;
type Kind = (typeof KINDS)[number];
const DAY = 86_400_000;

/** Strict real-calendar-date check; returns epoch ms or null. */
function day(s: unknown): number | null {
  if (typeof s !== "string" || !DATE.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00.000Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s ? null : t;
}

export async function POST(req: Request, _ctx?: unknown) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const db = getDb();
  const b = await readBody(req);
  try {
    if (typeof b.url === "string" && b.url.trim()) {
      const { id } = await addAcademicSource(db, u.id, { url: b.url.trim() });
      return json({ id }, 201);
    }
    if (!Array.isArray(b.periods) || b.periods.length === 0) return json({ error: "url or periods required" }, 400);
    // Validate everything first so a bad entry stores nothing.
    const items = (b.periods as Record<string, unknown>[]).map((p) => {
      const s = day(p?.start);
      const e = day(p?.end);
      if (s === null || e === null) throw new Error("Dates must be real YYYY-MM-DD dates");
      if (e < s) throw new Error("End must not be before start");
      if (!KINDS.includes(p.kind as Kind)) throw new Error("Invalid kind");
      if (typeof p.title !== "string" || !p.title.trim()) throw new Error("Title required");
      return {
        kind: p.kind as Kind,
        title: p.title,
        start: p.start as string,
        end: new Date(e + DAY).toISOString().slice(0, 10), // end is stored exclusive
      };
    });
    const ids: string[] = [];
    for (const it of items) ids.push((await addManualPeriod(db, u.id, it)).id);
    return json({ id: ids[0], ids }, 201);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid request" }, 400);
  }
}

export async function DELETE(req: Request, _ctx?: unknown) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return json({ error: "id required" }, 400);
  const r = getDb().prepare("DELETE FROM academic_periods WHERE id=? AND user_id=?").run(id, u.id);
  if (r.changes === 0) return json({ error: "not found" }, 404);
  return json({ ok: true });
}
