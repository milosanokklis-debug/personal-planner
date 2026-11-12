import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { startPlanRun } from "../start-run";
import { getDb } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { addAcademicSource } from "@/lib/integrations/academic";
import { removeAcademicPeriod, upsertAcademicPeriod } from "@/lib/integrations/store";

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
      startPlanRun(u);
      return json({ id }, 201);
    }
    if (!Array.isArray(b.periods) || b.periods.length === 0) return json({ error: "url or periods required" }, 400);
    // Validate everything first so a bad entry stores nothing.
    const items = (b.periods as unknown[]).map((raw) => {
      if (!raw || typeof raw !== "object") throw new Error("invalid period");
      const p = raw as Record<string, unknown>;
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
    const ids = db.transaction(() =>
      items.map((it) => {
        const id = randomUUID();
        upsertAcademicPeriod(db, u.id, {
          source: "manual",
          externalId: id,
          kind: it.kind,
          title: it.title.trim(),
          start: `${it.start}T00:00:00.000Z`,
          end: `${it.end}T00:00:00.000Z`,
        });
        return id;
      }),
    )();
    startPlanRun(u);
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
  const db = getDb();
  const row = db.prepare("SELECT source, external_id FROM academic_periods WHERE id=? AND user_id=?").get(id, u.id) as
    | { source: string; external_id: string }
    | undefined;
  if (!row) return json({ error: "not found" }, 404);
  removeAcademicPeriod(db, u.id, row.source, row.external_id);
  return json({ ok: true });
}
