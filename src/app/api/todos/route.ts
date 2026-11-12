import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createTodo, validateTodoInput } from "@/lib/todos";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateTodoInput(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const todo = createTodo(getDb(), user.id, v.value);
  return todo ? json(todo, 201) : json({ error: "goal or session not found" }, 404);
}
