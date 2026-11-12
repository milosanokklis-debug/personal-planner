import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { fail, parseRange } from "../../_time";
import { recordSessionDecision, type DecisionAction } from "@/lib/memory";

const ACTIONS = ["accept", "reject", "move"];

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const b = raw;
  if (typeof b.action !== "string" || !ACTIONS.includes(b.action)) return json({ error: "invalid-action" }, 400);
  let times: { start: string; end: string } | undefined;
  if (b.action === "move") {
    const range = parseRange(b.start, b.end);
    if (!range) return json({ error: "invalid-times" }, 400);
    if (range.a < Date.now()) return json({ error: "past-times" }, 400);
    times = { start: new Date(range.a).toISOString(), end: new Date(range.z).toISOString() };
  }
  const r = recordSessionDecision(getDb(), user.id, id, b.action as DecisionAction, times);
  return r.ok ? json({ ok: true }) : fail(r);
}
