import type { AuditorPatch } from "@ops-hub/client";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { patchAuditor } from "@/lib/ops/hub-admin";
import { AUDITOR_KEYS, CADENCES } from "@/lib/ops/hub-admin-stats";
import { opsOwnerId } from "@/lib/ops/owner";

type Ctx = { params: Promise<{ key: string }> };

const FIELDS: Record<keyof AuditorPatch, (v: unknown) => boolean> = {
  enabled: (v) => typeof v === "boolean",
  cadence: (v) => CADENCES.some((c) => c === v),
  run_now: (v) => v === true,
};

/** Body {enabled?, cadence?, run_now?: true} (at least one): the owner changes one auditor; answers the hub's Auditor. */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const { key: raw } = await params;
  const key = AUDITOR_KEYS.find((k) => k === raw);
  if (!key) return json({ error: `the auditor must be one of ${AUDITOR_KEYS.join(", ")}` }, 400);
  const body = await readBody(req);
  const entries = Object.entries(body);
  const valid = entries.length > 0 && entries.every(([k, v]) => Object.hasOwn(FIELDS, k) && FIELDS[k as keyof AuditorPatch](v));
  if (!valid) return json({ error: `the body takes enabled (boolean), cadence (${CADENCES.join(", ")}) and run_now (true)` }, 400);
  const r = await patchAuditor(key, body as AuditorPatch, req);
  if (r.ok) return json(r.value);
  return r.reason === "hub_error" && r.status === 409 ? json({ error: r.detail }, 409) : hubFailureResponse(r);
}
