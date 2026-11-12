import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { startPlanRun } from "../start-run";
import { getDb } from "@/lib/db";
import { addIcsAccount } from "@/lib/integrations/ics-source";

export async function POST(req: Request, _ctx?: unknown) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const b = await readBody(req);
  if (typeof b.url !== "string" || !b.url.trim()) return json({ error: "url required" }, 400);
  const label = typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 80) : undefined;
  try {
    const { id } = await addIcsAccount(getDb(), u.id, { url: b.url.trim(), label });
    startPlanRun(u);
    return json({ id }, 201);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid request" }, 400);
  }
}
