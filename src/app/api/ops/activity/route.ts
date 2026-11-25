import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { loadActivity, validateActivityQuery } from "@/lib/ops/activity";
import { hubFailureResponse } from "@/lib/ops/hub";

/** ?before=<event id>&type=<event type> -> {events (newest first, at most 100), older: the next page's before or null}. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateActivityQuery(new URL(req.url).searchParams);
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await loadActivity(v.value);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
