import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadFindings } from "@/lib/ops/hub-admin";
import { AUDITOR_KEYS } from "@/lib/ops/hub-admin-stats";
import { opsOwnerId } from "@/lib/ops/owner";

/** ?auditor= (optional): the hub's /admin/findings for the owner, {value: FindingsResponse | null}; null is a hub before v3.42. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const raw = new URL(req.url).searchParams.get("auditor");
  const auditor = raw === null ? null : AUDITOR_KEYS.find((k) => k === raw);
  if (auditor === undefined) return json({ error: `auditor must be one of ${AUDITOR_KEYS.join(", ")}` }, 400);
  const r = await loadFindings(auditor, Date.now());
  return r.ok ? json({ value: r.value }) : hubFailureResponse(r);
}
