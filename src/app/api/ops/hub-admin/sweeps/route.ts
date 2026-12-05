import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadSweeps } from "@/lib/ops/hub-admin";
import { opsOwnerId } from "@/lib/ops/owner";

/** The newest 50 sweeps of every device for the owner: {value: {sweeps} | null}; null is a hub before v3.42. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const r = await loadSweeps(Date.now());
  return r.ok ? json({ value: r.value }) : hubFailureResponse(r);
}
