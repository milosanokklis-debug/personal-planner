import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getProfile, setProfile } from "@/lib/memory/profile";
import { readCappedBody } from "@/lib/planner/body";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ profile: getProfile(getDb(), user.id) });
}

export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readCappedBody(req);
  if (body instanceof Response) return body;
  try {
    return json({ profile: setProfile(getDb(), user.id, body) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid profile" }, 400);
  }
}
