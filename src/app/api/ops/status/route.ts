import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubConfigured, hubReachable } from "@/lib/ops/hub";
import { futureBlockCount } from "@/lib/ops/plan";

/** Status that works without the hub: configured and futureBlocks are local, reachable is one GET /health. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const configured = hubConfigured();
  return json({ configured, reachable: configured ? await hubReachable() : false, futureBlocks: localBlocks(user.id) });
}

/** The status must answer even when the local store cannot (e.g. before migrations ran): null then. */
function localBlocks(userId: string): number | null {
  try {
    return futureBlockCount(getDb(), userId);
  } catch {
    return null;
  }
}
