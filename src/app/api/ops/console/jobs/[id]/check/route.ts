import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { fetchJobCheck } from "@/lib/ops/checks";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** The Taskmaster's checks of one finished job (hub v3.97); 404 from an older hub. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => fetchJobCheck(c, id));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
