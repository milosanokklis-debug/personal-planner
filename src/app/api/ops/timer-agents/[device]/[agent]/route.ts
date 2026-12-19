import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { opsOwnerId } from "@/lib/ops/owner";
import {
  actionBody, isTimerAgent, saveBody, saveTimerAgent, timerAgentAction, timerAgentFailure, timerAgentHistory,
} from "@/lib/ops/timer-agents";

type Ctx = { params: Promise<{ device: string; agent: string }> };

/** The owner, a known agent and (for writes) a same-origin request; else the refusal to send. */
async function gate(req: Request, ctx: Ctx, write: boolean) {
  if (write && !originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const { device, agent } = await ctx.params;
  if (!isTimerAgent(agent)) return json({ error: "agent must be canvas, email or scholarships" }, 400);
  return { device, agent };
}

/** The version history, newest first: {versions}. `?limit=` at most 50. */
export async function GET(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx, false);
  if (g instanceof Response) return g;
  const limit = Number(new URL(req.url).searchParams.get("limit"));
  const r = await timerAgentHistory(g.device, g.agent, Number.isInteger(limit) && limit >= 1 && limit <= 50 ? limit : undefined);
  return r.ok ? json({ versions: r.value }) : timerAgentFailure(r);
}

/** Saves a new version {settings, schedule, paused, base_version, note?}: 409 version_conflict, 422 {field, detail}. */
export async function PUT(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx, true);
  if (g instanceof Response) return g;
  const b = saveBody(await readBody(req));
  if (!b.ok) return json({ error: b.error }, 400);
  const r = await saveTimerAgent(g.device, g.agent, b.value, req);
  return r.ok ? json(r.value) : timerAgentFailure(r);
}

/** {action: "run"} asks the PC to run it now; {action: "revert", version, base_version} restores an earlier version. */
export async function POST(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx, true);
  if (g instanceof Response) return g;
  const b = actionBody(await readBody(req));
  if (!b.ok) return json({ error: b.error }, 400);
  const r = await timerAgentAction(g.device, g.agent, b.value, req);
  return r.ok ? json(r.value) : timerAgentFailure(r);
}
