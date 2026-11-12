import { requireApiUser } from "@/lib/auth/session";
import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { loadAccounts } from "@/lib/integrations/accounts-loader";

export async function GET(_req: Request, _ctx?: unknown) {
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  return json(loadAccounts(getDb(), u.id));
}
