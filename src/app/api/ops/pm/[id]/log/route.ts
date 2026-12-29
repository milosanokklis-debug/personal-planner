import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { loadBoardPmLog, logCursor, pmFailureResponse } from "@/lib/ops/pm-chat";

/** One board's PM log and health: the newest page, `?before=` an older one or `?after=` what is new. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const cursor = logCursor(req);
  if (!cursor) return json({ error: "bad_cursor" }, 400);
  const r = await loadBoardPmLog((await params).id, cursor);
  return r.ok ? json(r.value) : pmFailureResponse(r);
}
