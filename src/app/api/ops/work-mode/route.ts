import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { parseLane } from "@/lib/ops/lane";
import { loadWorkMode } from "@/lib/ops/work-mode";

/** The Work mode data for a client refresh. ?lane=work|personal filters the tasks; a failed hub block is null, still 200. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane(new URL(req.url).searchParams.get("lane"));
  return json(await loadWorkMode(getDb(), lane));
}
