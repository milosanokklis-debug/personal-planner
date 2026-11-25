import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { loadOpenTasks, validateManualTask } from "@/lib/ops/tasks";

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadOpenTasks();
  return r.ok ? json({ tasks: r.value }) : hubFailureResponse(r);
}

/** Adds a manual task. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateManualTask(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.upsertTask(v.value));
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
