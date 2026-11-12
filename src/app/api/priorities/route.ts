import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { addPriority, listPriorities } from "@/lib/memory/priorities";
import { readCappedBody } from "@/lib/planner/body";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ priorities: listPriorities(getDb(), user.id) });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const b = await readCappedBody(req);
  if (b instanceof Response) return b;
  const db = getDb();
  const rank = Math.max(0, ...listPriorities(db, user.id).map((p) => p.rank)) + 1;
  try {
    const priority = addPriority(db, user.id, {
      name: b.name as string, area: b.area as string, weight: b.weight as number, rank, notes: b.notes as string | undefined,
    });
    return json({ priority }, 201);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid priority" }, 400);
  }
}

/** Reorder: {order: [ids]} sets rank 1..n; every id must be the caller's, else 404 and nothing changes. */
export async function PATCH(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const b = await readCappedBody(req);
  if (b instanceof Response) return b;
  const order = b.order;
  if (!Array.isArray(order) || order.some((x) => typeof x !== "string") || new Set(order).size !== order.length) {
    return json({ error: "order must be a list of unique ids" }, 400);
  }
  const db = getDb();
  const mine = new Set(listPriorities(db, user.id).map((p) => p.id));
  if (order.some((id) => !mine.has(id))) return json({ error: "not found" }, 404);
  if (order.length !== mine.size) return json({ error: "order must list every priority" }, 400);
  db.transaction(() => {
    order.forEach((id, i) => db.prepare("UPDATE priorities SET rank=? WHERE id=? AND user_id=?").run(i + 1, id, user.id));
  })();
  return json({ priorities: listPriorities(db, user.id) });
}
