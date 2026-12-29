import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadOverview } from "@/lib/ops/overview";

/** Every board; what the open overview page polls. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadOverview();
  if (r.ok) return json(r.value);
  return r.reason === "old_hub" ? json({ error: "old_hub" }, 503) : hubFailureResponse(r);
}
