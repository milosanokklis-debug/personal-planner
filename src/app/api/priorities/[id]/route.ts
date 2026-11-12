import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { deletePriority, updatePriority } from "@/lib/memory/priorities";
import { readCappedBody } from "@/lib/planner/body";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const b = await readCappedBody(req);
  if (b instanceof Response) return b;
  try {
    const priority = updatePriority(getDb(), user.id, id, {
      name: b.name as string | undefined, area: b.area as string | undefined, weight: b.weight as number | undefined,
      rank: b.rank as number | undefined, notes: b.notes as string | undefined,
    });
    return priority ? json({ priority }) : json({ error: "not found" }, 404);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid priority" }, 400);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  return deletePriority(getDb(), user.id, id) ? json({ ok: true }) : json({ error: "not found" }, 404);
}
