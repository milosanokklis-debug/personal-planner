import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { postAuditorTest } from "@/lib/ops/hub-admin";
import { TEST_RUN_KEYS } from "@/lib/ops/hub-admin-stats";
import { opsOwnerId } from "@/lib/ops/owner";

type Ctx = { params: Promise<{ key: string }> };

/** Body {target} (1 to 300 characters): the owner starts a one-shot test run (hub v3.48); answers the hub's job with 201. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const { key: raw } = await params;
  const key = TEST_RUN_KEYS.find((k) => k === raw);
  if (!key) return json({ error: `the test run takes ${TEST_RUN_KEYS.join(" or ")}` }, 400);
  const body = await readBody(req);
  const target = typeof body.target === "string" ? body.target.trim() : "";
  if (Object.keys(body).some((k) => k !== "target") || !target || target.length > 300) {
    return json({ error: "the body takes target (1 to 300 characters)" }, 400);
  }
  const r = await postAuditorTest(key, target, req);
  if (r.ok) return json(r.value, 201);
  return r.reason === "hub_error" && r.status === 409 ? json({ error: r.detail }, 409) : hubFailureResponse(r);
}
