import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { loadDevices, validateDevice } from "@/lib/ops/devices";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadDevices();
  return r.ok ? json({ devices: r.value }) : hubFailureResponse(r);
}

/** Registers a device; returns it with its id. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateDevice(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.registerDevice(v.value));
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
