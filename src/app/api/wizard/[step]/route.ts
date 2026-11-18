import { getCurrentUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { saveStep, STEPS, WizardInputError, type Step } from "@/lib/wizard";

export async function PUT(req: Request, ctx: { params: Promise<{ step: string }> }) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const { step } = await ctx.params;
  if (!STEPS.includes(step as Step)) return json({ error: "unknown step" }, 400);
  const body = await req.json().catch(() => undefined);
  try {
    saveStep(getDb(), user.id, step as Step, body, new Date());
  } catch (e) {
    if (e instanceof WizardInputError) return json({ error: e.message }, 400);
    return json({ error: "Save failed" }, 500);
  }
  return json({ ok: true });
}
