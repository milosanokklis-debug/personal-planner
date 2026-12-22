import type { OwnerTodo } from "@ops-hub/client";
import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { clearLaneMarks, type TodoClosed } from "./checks";
import { hubFailureResponse, withHub, type PersonClient } from "./hub";

type Ctx = { params: Promise<{ id: string }> };

/** A POST that closes an owner to-do on the hub as the signed-in person. */
export const ownerTodoRoute = (close: (c: PersonClient, id: string) => Promise<OwnerTodo>) => async (req: Request, { params }: Ctx): Promise<Response> => {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => close(c, id), { ownerFrom: req });
  // Also after a failure: a write that timed out can have reached the hub.
  clearLaneMarks();
  if (!r.ok) return hubFailureResponse(r);
  return json({ state: r.value.state, closedAt: r.value.closed_at } satisfies TodoClosed);
};
