import { getCurrentUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { completeWizard } from "@/lib/wizard";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  completeWizard(getDb(), user.id);
  return json({ ok: true });
}
