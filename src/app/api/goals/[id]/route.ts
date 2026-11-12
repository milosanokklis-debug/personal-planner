import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { deleteGoal, getGoal, updateGoal } from "@/lib/goals";
import { validateGoalInput } from "@/lib/goals/schema";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => json({ error: "not found" }, 404);

export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const goal = getGoal(getDb(), user.id, (await params).id);
  return goal ? json(goal) : notFound();
}

export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const db = getDb();
  if (!getGoal(db, user.id, id)) return notFound();
  const v = validateGoalInput(await readBody(req), true);
  if (!v.ok) return json({ error: v.error }, 400);
  const goal = updateGoal(db, user.id, id, v.value);
  return goal ? json(goal) : notFound();
}

export async function DELETE(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return deleteGoal(getDb(), user.id, (await params).id) ? json({ ok: true }) : notFound();
}
