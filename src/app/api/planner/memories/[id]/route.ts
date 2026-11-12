import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { fail } from "../../_time";
import { acceptProposal, listMemories, deleteMemory, pinMemory, rejectProposal, updateMemory, type MemoryKind } from "@/lib/memory";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const b = raw;
  if (b.pinned !== undefined && typeof b.pinned !== "boolean") return json({ error: "invalid-pinned" }, 400);
  if (b.status !== undefined && b.status !== "active" && b.status !== "rejected") return json({ error: "invalid-status" }, 400);
  const db = getDb();
  const cur = listMemories(db, user.id).find((m) => m.id === id);
  if (!cur) return json({ error: "not-found" }, 404);
  if (b.status !== undefined && cur.status !== "proposed") return json({ error: "not-proposed" }, 409);
  class Abort extends Error {
    constructor(readonly r: { ok: false; error: string }) {
      super(r.error);
    }
  }
  const step = (r: { ok: boolean; error?: string }) => {
    if (!r.ok) throw new Abort(r as { ok: false; error: string });
  };
  try {
    db.transaction(() => {
      if (b.content !== undefined || b.kind !== undefined) {
        step(updateMemory(db, user.id, id, { content: b.content as string | undefined, kind: b.kind as MemoryKind | undefined }));
      }
      if (typeof b.pinned === "boolean") step(pinMemory(db, user.id, id, b.pinned));
      if (b.status !== undefined) step(b.status === "active" ? acceptProposal(db, user.id, id) : rejectProposal(db, user.id, id));
    })();
  } catch (e) {
    if (e instanceof Abort) return fail(e.r);
    throw e;
  }
  return json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const r = deleteMemory(getDb(), user.id, id);
  return r.ok ? json({ ok: true }) : fail(r);
}
