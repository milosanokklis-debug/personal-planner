import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { askAboutConnection, helpmeeBody } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";

/** Body {device, name}: the owner's Ask me, one hub notification with the connection's fix step. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const b = await readBody(req);
  if (!helpmeeBody(b)) return json({ error: "device and name are required" }, 400);
  const r = await askAboutConnection(b.device as string, b.name as string);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
