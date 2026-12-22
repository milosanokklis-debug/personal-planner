import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseAfter } from "@/lib/ops/console";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

/** The Concierge's own console (hub v3.92) and its messages: ?after=<seq> reads forward (polling), else the latest ones. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  if (!after.ok) return json({ error: "after must be a non-negative integer" }, 400);
  const q = after.value === null ? undefined : { after: after.value };
  const r = await withHub(async (c) => {
    const [console, messages] = await Promise.all([c.conciergeConsole(), c.conciergeMessages(q)]);
    return { console, messages };
  });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
