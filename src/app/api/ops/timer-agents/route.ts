import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";
import { listTimerAgents } from "@/lib/ops/timer-agents";

/** The PC timer agents with their current settings, status, last run and run request: {agents}. Owner only. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const r = await listTimerAgents();
  return r.ok ? json({ agents: r.value }) : hubFailureResponse(r);
}
