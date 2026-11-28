import { getDb } from "@/lib/db";
import { jobAttachments } from "@/lib/attachments/store";
import { jobAttachmentCaller } from "@/lib/ops/job-attachments";

/** ?job=<hub job id>: the files the concierge gave that job, [{id, name, mime, size, sha256}] (the opsctl listener). */
export async function GET(req: Request) {
  const db = getDb();
  const c = await jobAttachmentCaller(req, db);
  if (c instanceof Response) return c;
  return Response.json(jobAttachments(db, c.userId, c.jobId), { headers: { "cache-control": "private, no-store" } });
}
