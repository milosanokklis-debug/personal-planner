import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { ownerWrite } from "@/lib/ops/owner-write";
import { dropPmReads, loadPmChat, pmFailureResponse } from "@/lib/ops/pm-chat";
import { MAX_MESSAGE } from "@/lib/ops/pm-chat-shape";

type Ctx = { params: Promise<{ id: string }> };

/** The chat with one board's PM. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadPmChat((await params).id);
  return r.ok ? json(r.value) : pmFailureResponse(r);
}

/** {text}: the owner's message to this board's PM and to no other. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { text } = await readBody(req);
  if (typeof text !== "string" || !text.trim() || text.length > MAX_MESSAGE) return json({ error: `text must be 1 to ${MAX_MESSAGE} characters` }, 400);
  const { id } = await params;
  const res = await ownerWrite(req, (c) => c.sendBoardMessage(id, text.trim()), 201);
  dropPmReads(id);
  return res;
}
