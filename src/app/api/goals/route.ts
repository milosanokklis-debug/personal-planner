import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createGoal, listGoals } from "@/lib/goals";
import { validateGoalInput } from "@/lib/goals/schema";

export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const tab = new URL(req.url).searchParams.get("tab") ?? undefined;
  return json({ goals: listGoals(getDb(), user.id, { tab }) });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateGoalInput(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  return json(createGoal(getDb(), user.id, v.value), 201);
}
