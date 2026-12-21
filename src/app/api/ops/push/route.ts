import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { pushConfig } from "@/lib/ops/push-config";

/** {configured, config}: the Firebase web config the "Phone notifications" toggle needs. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const config = pushConfig();
  return json(config ? { configured: true, config } : { configured: false });
}

const tokenOf = (b: Record<string, unknown>) => (typeof b.token === "string" && b.token.trim() ? b.token.trim() : null);

/** {token, name?}: registers this browser's FCM token with the hub as platform web. 400 {error} without a token. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const b = await readBody(req);
  const token = tokenOf(b);
  if (!token) return json({ error: "invalid", field: "token" }, 400);
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 200) : undefined;
  const r = await withHub((c) => c.registerPush({ token, platform: "web", name }), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** {token}: removes this browser's token from the hub. */
export async function DELETE(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const token = tokenOf(await readBody(req));
  if (!token) return json({ error: "invalid", field: "token" }, 400);
  const r = await withHub((c) => c.unregisterPush(token), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
