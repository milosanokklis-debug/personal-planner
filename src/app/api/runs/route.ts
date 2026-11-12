import { getCurrentUser } from "@/lib/auth/session";
import { appUrl } from "@/lib/auth/google";
import { getDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";

export async function POST(req: Request) {
  if (req.headers.get("origin") !== appUrl().origin) return new Response(null, { status: 403 });
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  try {
    const runId = await runForUser(user, "manual");
    return Response.json({ runId }, { status: 202 });
  } catch {
    return Response.json({ error: "Run failed" }, { status: 500 });
  }
}

export async function GET(_req: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const runs = getDb()
    .prepare(
      `SELECT id, kind, "trigger", status, started_at, finished_at
       FROM agent_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 20`,
    )
    .all(user.id);
  return Response.json({ runs });
}
