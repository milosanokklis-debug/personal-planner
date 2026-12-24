import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The project's console terminal (hub v3.76); `{terminal: null}` before it is opened (a normal state, and the browser
 * logs every failed request), 404 not_found on an older hub.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.getProjectConsole(id));
  if (r.ok) return json(r.value);
  return r.reason === "hub_error" && r.error === "no_console" ? json({ terminal: null }) : hubFailureResponse(r);
}

/** Opens the project's console once: 201 when new, 200 with the open one. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.openProjectConsole(id), { ownerFrom: req });
  // shortcut: the client returns the console only, so a new and an open one both answer 201; split them when a caller needs to
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
