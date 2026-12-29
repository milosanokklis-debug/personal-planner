import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { dropManagedMode, loadManagedMode, REFRESH_MS, type ManagedModeData } from "@/lib/ops/managed-mode";
import { ownerWrite } from "@/lib/ops/owner-write";

/** The readiness of AI-managed mode; `?refresh=1` reads the hub again when the kept numbers are over a minute old. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadManagedMode(new URL(req.url).searchParams.get("refresh") === "1" ? REFRESH_MS : undefined);
  if (r.ok) return json(r.value);
  return r.reason === "old_hub" ? json({ error: "old_hub" }, 503) : hubFailureResponse(r);
}

/** {default_mode, confirm_not_ready?}: the owner sets the mode new projects start with. */
export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { default_mode: mode, confirm_not_ready: confirmed } = await readBody(req);
  if (mode !== "classic" && mode !== "managed") return json({ error: "default_mode must be classic or managed" }, 400);
  if (confirmed !== undefined && typeof confirmed !== "boolean") return json({ error: "confirm_not_ready must be true or false" }, 400);
  const res = await ownerWrite(req, async (c): Promise<ManagedModeData> => {
    const managed = await c.setDefaultMode(mode, confirmed ? { confirm_not_ready: true } : undefined);
    return { managed, readAt: new Date().toISOString() };
  });
  dropManagedMode(); // after a failure too: the change may have arrived
  return res;
}
