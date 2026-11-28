import { verifyServiceToken } from "@/lib/auth/access";
import { requireApiUser } from "@/lib/auth/session";
import type { Db } from "@/lib/db";
import { isJobId } from "@/lib/attachments/store";
import { opsOwnerId } from "./owner";

/**
 * Who may read a job's attachments (/api/ops/job-attachments): the opsctl listener with an allowlisted Access service
 * token (ACCESS_SERVICE_CLIENT_IDS), acting for the ops owner, or the signed-in owner. Returns the user id and job id,
 * or the refusal. Service tokens are accepted on these routes only.
 */
export async function jobAttachmentCaller(req: Request, db: Db): Promise<{ userId: string; jobId: string } | Response> {
  let userId: string | null;
  if (await verifyServiceToken(req.headers)) {
    userId = opsOwnerId(db);
    if (!userId) return Response.json({ error: "no ops owner" }, { status: 404 });
  } else {
    const user = await requireApiUser();
    if (user instanceof Response) return user;
    userId = user.id;
  }
  const jobId = new URL(req.url).searchParams.get("job");
  if (!isJobId(jobId)) return Response.json({ error: "job must be a job id" }, { status: 400 });
  return { userId, jobId };
}
