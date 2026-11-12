import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { startPlanRun } from "../start-run";
import { getDb } from "@/lib/db";
import { addCanvasAccount } from "@/lib/integrations/canvas";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export async function POST(req: Request, _ctx?: unknown) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const b = await readBody(req);
  try {
    const { id } = await addCanvasAccount(getDb(), u.id, {
      feedUrl: str(b.feedUrl),
      baseUrl: str(b.baseUrl),
      token: str(b.token),
    });
    startPlanRun(u);
    return json({ id }, 201);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid request" }, 400);
  }
}
