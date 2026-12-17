import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { loadConnections } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";

/** Every lane's connections (the pane's 60 s refresh). */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadConnections();
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
