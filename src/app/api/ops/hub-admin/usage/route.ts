import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadAdminUsage } from "@/lib/ops/hub-admin";
import { USAGE_BY, USAGE_RANGES } from "@/lib/ops/hub-admin-stats";
import { opsOwnerId } from "@/lib/ops/owner";

/** ?by=&range= (fixed lists): the hub's /admin/usage for the owner, {value: AdminUsage | null}; null is a hub before v3.41. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const q = new URL(req.url).searchParams;
  const by = USAGE_BY.find((b) => b === q.get("by"));
  const range = USAGE_RANGES.find((r) => r === q.get("range"));
  if (!by || !range) return json({ error: `by must be one of ${USAGE_BY.join(", ")}; range one of ${USAGE_RANGES.join(", ")}` }, 400);
  const r = await loadAdminUsage(by, range, Date.now());
  return r.ok ? json({ value: r.value }) : hubFailureResponse(r);
}
