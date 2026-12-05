import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadAdminHealth } from "@/lib/ops/hub-admin";
import { opsOwnerId } from "@/lib/ops/owner";

/** The hub's /admin/health for the owner: {value: AdminHealth | null}; null is a hub before v3.41. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const r = await loadAdminHealth(Date.now());
  return r.ok ? json({ value: r.value }) : hubFailureResponse(r);
}
