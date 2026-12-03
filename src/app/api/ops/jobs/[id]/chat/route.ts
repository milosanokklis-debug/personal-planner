import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseAfter, validateConsoleText } from "@/lib/ops/console";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** A PLAN job's Qualifier chat (hub v3.25), oldest first; `after` reads forward from a seq. */
export async function GET(req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  if (!after.ok) return json({ error: "after must be a seq" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.jobChat(id, after.value === null ? undefined : { after: after.value }));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** The owner's message to the job's Qualifier; in needs_answers it answers, in awaiting_approval it rejects. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const text = validateConsoleText((await readBody(req)).text);
  if (text === null) return json({ error: "text must be 1 to 20000 characters" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.postJobChat(id, text), { ownerFrom: req });
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
