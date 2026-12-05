import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadAuditors, setKillSwitch } from "@/lib/ops/hub-admin";
import { opsOwnerId } from "@/lib/ops/owner";

/** The hub's /admin/auditors for the owner: {value: AuditorsResponse | null}; null is a hub before v3.42. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const r = await loadAuditors(Date.now());
  return r.ok ? json({ value: r.value }) : hubFailureResponse(r);
}

/** Body {kill_switch: boolean} only: the owner pauses or resumes every auditor; answers the hub's AuditorsResponse. */
export async function PATCH(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const body = await readBody(req);
  const keys = Object.keys(body);
  if (keys.length !== 1 || typeof body.kill_switch !== "boolean") return json({ error: "the body must be {kill_switch: boolean}" }, 400);
  const r = await setKillSwitch(body.kill_switch, req);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
