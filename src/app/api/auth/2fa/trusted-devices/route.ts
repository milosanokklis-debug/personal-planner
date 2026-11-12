import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { listTrustedDevices, revokeAllTrustedDevices, revokeTrustedDevice } from "@/lib/auth/trusted-devices";

// Accepts (and ignores) the request so callers can pass it like any route handler.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function GET(_req?: Request) {
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  return json({ devices: await listTrustedDevices(u.id) });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const body = await readBody(req);
  if (body.all === true) {
    revokeAllTrustedDevices(u.id);
    return json({ ok: true });
  }
  if (typeof body.id !== "string") return json({ error: "bad_request" }, 400);
  if (!revokeTrustedDevice(u.id, body.id)) return json({ error: "not_found" }, 404);
  return json({ ok: true });
}
