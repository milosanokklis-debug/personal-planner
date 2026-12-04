import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { SECTION_KEY_RE } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

const MAX_KEYS = 50;

/** Marks ready sections {keys} to start together (hub v3.39); the hub's build limits queue the extra jobs. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { keys } = await readBody(req);
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_KEYS || new Set(keys).size !== keys.length
    || keys.some((k) => typeof k !== "string" || !SECTION_KEY_RE.test(k)))
    return json({ error: `keys must be 1 to ${MAX_KEYS} distinct section keys` }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.startSections(id, keys as string[]), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
