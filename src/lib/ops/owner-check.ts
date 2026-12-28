import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { opsOwnerId } from "./owner";

/** The refusal of a request that is not the ops owner's, from this site; null when it is. */
export async function ownerCheck(req: Request): Promise<Response | null> {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return user.id === opsOwnerId(getDb()) ? null : json({ error: "owner_only" }, 403);
}
