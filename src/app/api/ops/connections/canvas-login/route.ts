import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { canvasLoginBody, readCanvasLogin, startCanvasLogin } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";

async function ownerCheck(req: Request): Promise<Response | null> {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return user.id === opsOwnerId(getDb()) ? null : json({ error: "owner_only" }, 403);
}

/** Body {device, label}: the owner asks that PC to open its Canvas sign-in window; the hub's request row. */
export async function POST(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const b = await readBody(req);
  if (!canvasLoginBody(b)) return json({ error: "device and a Canvas account label (letters, digits, - and _, at most 32) are required" }, 400);
  const r = await startCanvasLogin(b.device as string, b.label as string);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** ?id=: the state of a sign-in request the owner started. */
export async function GET(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id || id.length > 200) return json({ error: "id is required" }, 400);
  const r = await readCanvasLogin(id);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
