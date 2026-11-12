import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { recordSessionDecision, type DecisionAction } from "@/lib/memory";

const ACTIONS = ["accept", "reject", "move"];

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const b = await readBody(req);
  if (typeof b.action !== "string" || !ACTIONS.includes(b.action)) return json({ error: "invalid-action" }, 400);
  const times = b.action === "move" ? { start: String(b.start ?? ""), end: String(b.end ?? "") } : undefined;
  const r = recordSessionDecision(getDb(), user.id, id, b.action as DecisionAction, times);
  if (r.ok) return json({ ok: true });
  return json({ error: r.error }, r.error === "not-found" ? 404 : 400);
}
