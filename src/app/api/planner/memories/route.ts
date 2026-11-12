import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { createMemory, listMemories, type MemoryKind } from "@/lib/memory";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ memories: listMemories(getDb(), user.id) });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const b = raw;
  const r = createMemory(getDb(), user.id, { kind: b.kind as MemoryKind, content: b.content as string });
  return r.ok ? json({ memory: r.memory }, 201) : json({ error: r.error }, 400);
}
