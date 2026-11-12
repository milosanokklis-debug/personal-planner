import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { decide, getReview, ReviewError, type Decision } from "@/lib/documents/review";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  try {
    return json(getReview(getDb(), user.id, id));
  } catch (e) {
    if (e instanceof ReviewError) return json({ error: "not found" }, 404);
    throw e;
  }
}

export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const body = await readBody(req);
  const input = body.acceptAllNew === true ? ({ acceptAllNew: true } as const) : Array.isArray(body.decisions) ? (body.decisions as Decision[]) : null;
  if (!input) return json({ error: "decisions or acceptAllNew required" }, 400);
  const db = getDb();
  try {
    decide(db, user.id, id, input);
  } catch (e) {
    if (e instanceof ReviewError) return json({ error: e.message }, e.message === "not found" || e.message === "item not found" ? 404 : e.message === "item not pending" ? 409 : 400);
    throw e;
  }
  return json(getReview(db, user.id, id));
}
