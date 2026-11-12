import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { setDone } from "@/lib/todos";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const body = await readBody(req);
  if (typeof body.done !== "boolean") return json({ error: "done must be a boolean" }, 400);
  const out = setDone(getDb(), user.id, id, body.done);
  return out ? json(out) : json({ error: "not found" }, 404);
}
