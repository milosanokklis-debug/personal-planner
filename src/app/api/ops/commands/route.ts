import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { recentCommands, updateAllDevices } from "@/lib/ops/commands";
import { hubFailureResponse } from "@/lib/ops/hub";

/** The latest device update commands, for the Settings page. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await recentCommands();
  return r.ok ? json({ commands: r.value }) : hubFailureResponse(r);
}

/** Asks every registered device to update itself (one command each; an active one is reused by the hub). */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await updateAllDevices();
  return r.ok ? json({ commands: r.value }) : hubFailureResponse(r);
}
