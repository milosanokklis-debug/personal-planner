import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { cancelCredential, credentialBody, readCredential, sendCredential, startCredential } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";

async function ownerCheck(req: Request): Promise<Response | null> {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return user.id === opsOwnerId(getDb()) ? null : json({ error: "owner_only" }, 403);
}

/** Body {device, name} asks that device to take a credential for the connection, {id, sealed} sends the text the browser encrypted to it, {id, cancel: true} ends it. Any other field is refused, so no plain value goes on. */
export async function POST(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const b = credentialBody(await readBody(req));
  if (!b) return json({ error: "exactly device and name, id and sealed, or id and cancel are required" }, 400);
  const r = "device" in b ? await startCredential(b.device, b.name) : "sealed" in b ? await sendCredential(b.id, b.sealed) : await cancelCredential(b.id);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** ?id=: the state of a request. */
export async function GET(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id || id.length > 200) return json({ error: "id is required" }, 400);
  const r = await readCredential(id);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
