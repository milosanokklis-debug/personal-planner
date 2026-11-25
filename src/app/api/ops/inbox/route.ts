import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadInbox } from "@/lib/ops/inbox";

/** The hub's notifications from the last 7 days, newest first, without the one-tap link urls. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadInbox();
  return r.ok ? json({ notifications: r.value }) : hubFailureResponse(r);
}
