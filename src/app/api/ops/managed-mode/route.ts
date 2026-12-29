import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadManagedMode, REFRESH_MS } from "@/lib/ops/managed-mode";

/** The readiness of AI-managed mode; `?refresh=1` reads the hub again when the kept numbers are over a minute old. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadManagedMode(new URL(req.url).searchParams.get("refresh") === "1" ? REFRESH_MS : undefined);
  if (r.ok) return json(r.value);
  return r.reason === "old_hub" ? json({ error: "old_hub" }, 503) : hubFailureResponse(r);
}
