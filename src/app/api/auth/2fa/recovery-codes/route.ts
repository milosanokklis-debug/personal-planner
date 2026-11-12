import { json, originOk } from "@/lib/auth/origin";
import { replaceRecoveryCodes } from "@/lib/auth/recovery";
import { requireApiUser } from "@/lib/auth/session";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  return json({ recoveryCodes: replaceRecoveryCodes(u.id) });
}
