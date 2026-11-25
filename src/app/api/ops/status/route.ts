import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubConfigured, hubReachable } from "@/lib/ops/hub";

/** Status that works without the hub: configured is local, reachable is one GET /health. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const configured = hubConfigured();
  return json({ configured, reachable: configured ? await hubReachable() : false });
}
