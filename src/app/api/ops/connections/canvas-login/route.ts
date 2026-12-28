import { json, readBody } from "@/lib/auth/origin";
import { canvasLoginBody, readCanvasLogin, startCanvasLogin } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { ownerCheck } from "@/lib/ops/owner-check";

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
