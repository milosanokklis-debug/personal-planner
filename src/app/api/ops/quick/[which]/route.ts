import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ which: string }> };

/** The hub's quick answers (contract v2.12), shown as buttons that work without the concierge. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { which } = await params;
  if (which !== "today" && which !== "next" && which !== "due") return json({ error: "not_found" }, 404);
  const r = await withHub((c) => (which === "today" ? c.quickToday() : which === "next" ? c.quickNext() : c.quickDue()));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
