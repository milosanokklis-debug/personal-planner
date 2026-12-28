import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadKanban } from "@/lib/ops/kanban";

type Ctx = { params: Promise<{ id: string }> };

/** One Kanban board and the list of boards; what the open page polls. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadKanban((await params).id);
  if (r.ok) return json(r.value);
  if (r.reason === "old_hub") return json({ error: "old_hub" }, 503);
  if (r.reason === "no_board") return json({ error: "no_board", boards: r.boards }, 404);
  return hubFailureResponse(r);
}
