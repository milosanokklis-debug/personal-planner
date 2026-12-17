import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { testBody, testConnections } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";

/** Body {lane, device?}: the owner re-tests a lane's devices, or one; {queued, skipped}. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const b = testBody(await readBody(req));
  if (!b.ok) return json({ error: b.error }, 400);
  const r = await testConnections(b.value);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
