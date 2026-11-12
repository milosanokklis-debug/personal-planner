import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createTodo, validateTodoInput } from "@/lib/todos";

function dbError(e: unknown) {
  const constraint = e instanceof Error && /constraint/i.test(`${(e as { code?: string }).code ?? ""} ${e.message}`);
  return constraint ? json({ error: "invalid todo" }, 400) : json({ error: "internal error" }, 500);
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateTodoInput(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  let todo;
  try {
    todo = createTodo(getDb(), user.id, v.value);
  } catch (e) {
    return dbError(e);
  }
  return todo ? json(todo, 201) : json({ error: "goal or session not found" }, 404);
}
