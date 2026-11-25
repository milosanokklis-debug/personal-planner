import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadPending } from "@/lib/ops/proposals";

/** Pending calendar proposals. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadPending();
  return r.ok ? json({ proposals: r.value }) : hubFailureResponse(r);
}
