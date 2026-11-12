import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { acceptProposal, deleteMemory, pinMemory, rejectProposal, updateMemory, type Fail, type MemoryKind } from "@/lib/memory";

type Ctx = { params: Promise<{ id: string }> };
const fail = (r: Fail) => json({ error: r.error }, r.error === "not-found" ? 404 : 400);

export async function PATCH(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const b = await readBody(req);
  if (b.pinned !== undefined && typeof b.pinned !== "boolean") return json({ error: "invalid-pinned" }, 400);
  if (b.status !== undefined && b.status !== "active" && b.status !== "rejected") return json({ error: "invalid-status" }, 400);
  const db = getDb();
  if (b.content !== undefined || b.kind !== undefined) {
    const r = updateMemory(db, user.id, id, { content: b.content as string | undefined, kind: b.kind as MemoryKind | undefined });
    if (!r.ok) return fail(r);
  }
  if (typeof b.pinned === "boolean") {
    const r = pinMemory(db, user.id, id, b.pinned);
    if (!r.ok) return fail(r);
  }
  if (b.status !== undefined) {
    const r = b.status === "active" ? acceptProposal(db, user.id, id) : rejectProposal(db, user.id, id);
    if (!r.ok) return fail(r);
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
