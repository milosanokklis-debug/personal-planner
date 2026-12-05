import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { addHubRepo, loadHubRepos } from "@/lib/ops/hub-repos";
import { opsOwnerId } from "@/lib/ops/owner";

/** The hub lane's repo allowlist: {repos}. */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadHubRepos();
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** Body {repo: "owner/name"}: the owner adds a repo; the hub validates it (422 passes through). */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.id !== opsOwnerId(getDb())) return json({ error: "owner_only" }, 403);
  const { repo } = await readBody(req);
  if (typeof repo !== "string" || !repo.trim() || repo.length > 200) return json({ error: "repo is required" }, 400);
  const r = await addHubRepo(repo, req);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
