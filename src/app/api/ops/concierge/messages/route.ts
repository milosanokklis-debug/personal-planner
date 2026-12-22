import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { validateConsoleText } from "@/lib/ops/console";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

/** An owner message {text} to the Concierge's own console (hub v3.92). The hub takes it only with the owner's verified Access JWT (403 not_owner). */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const text = validateConsoleText((await readBody(req)).text);
  if (text === null) return json({ error: "text must be 1 to 20000 characters" }, 400);
  const r = await withHub((c) => c.postConciergeMessage(text), { ownerFrom: req });
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
