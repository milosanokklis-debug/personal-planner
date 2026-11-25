import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { readGoals, saveGoals, validateGoals } from "@/lib/ops/goals";

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json(readGoals(getDb(), user.id));
}

export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateGoals(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  saveGoals(getDb(), user.id, v.value);
  return json(v.value);
}
